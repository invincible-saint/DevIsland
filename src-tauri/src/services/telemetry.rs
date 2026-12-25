use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use sysinfo::Networks;
use tauri::{AppHandle, Emitter};

use crate::win32::fullscreen::is_fullscreen_active;
use crate::win32::gpu::GpuSampler;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryUpdatePayload {
    pub rx_bytes_per_sec: u64,
    pub tx_bytes_per_sec: u64,
    pub ping_ms: Option<u64>,
    pub gpu_name: Option<String>,
    pub gpu_utilization: Option<f32>,
    pub vram_used_bytes: u64,
    pub vram_total_bytes: u64,
}

pub fn compute_bytes_per_sec(delta_bytes: u64, elapsed_ms: u128) -> u64 {
    if elapsed_ms == 0 {
        return 0;
    }
    ((u128::from(delta_bytes) * 1000) / elapsed_ms) as u64
}

pub fn spawn_telemetry_watcher(app: AppHandle) {
    let ping_ms_atomic = Arc::new(AtomicI64::new(-1));
    let ping_writer = Arc::clone(&ping_ms_atomic);

    // Async TCP latency check to 1.1.1.1:443 every 5 seconds (paused when fullscreen)
    tauri::async_runtime::spawn(async move {
        let target = SocketAddr::from(([1, 1, 1, 1], 443));
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        loop {
            interval.tick().await;
            if is_fullscreen_active() {
                continue;
            }

            let start = Instant::now();
            let result = tokio::task::spawn_blocking(move || {
                TcpStream::connect_timeout(&target, Duration::from_secs(2))
            })
            .await;

            match result {
                Ok(Ok(stream)) => {
                    drop(stream);
                    ping_writer.store(start.elapsed().as_millis() as i64, Ordering::SeqCst);
                }
                _ => {
                    ping_writer.store(-1, Ordering::SeqCst);
                }
            }
        }
    });

    // Dedicated background thread for sysinfo network + DXGI/PDH GPU sampling every 1.5s
    std::thread::spawn(move || {
        let mut networks = Networks::new_with_refreshed_list();
        let gpu_sampler = GpuSampler::new();
        let mut last_tick = Instant::now();

        loop {
            std::thread::sleep(Duration::from_millis(1500));

            if is_fullscreen_active() {
                last_tick = Instant::now();
                continue;
            }

            networks.refresh(true);
            let elapsed_ms = last_tick.elapsed().as_millis().max(1);
            last_tick = Instant::now();

            let mut total_rx: u64 = 0;
            let mut total_tx: u64 = 0;
            for (iface, data) in networks.iter() {
                if iface.to_ascii_lowercase().contains("loopback") {
                    continue;
                }
                total_rx = total_rx.saturating_add(data.received());
                total_tx = total_tx.saturating_add(data.transmitted());
            }

            let gpu = gpu_sampler.sample();
            let raw_ping = ping_ms_atomic.load(Ordering::SeqCst);
            let ping_ms = if raw_ping >= 0 {
                Some(raw_ping as u64)
            } else {
                None
            };

            let payload = TelemetryUpdatePayload {
                rx_bytes_per_sec: compute_bytes_per_sec(total_rx, elapsed_ms),
                tx_bytes_per_sec: compute_bytes_per_sec(total_tx, elapsed_ms),
                ping_ms,
                gpu_name: gpu.name,
                gpu_utilization: gpu.utilization_percent,
                vram_used_bytes: gpu.vram_used_bytes,
                vram_total_bytes: gpu.vram_total_bytes,
            };

            let _ = app.emit("island://telemetry-update", payload);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::compute_bytes_per_sec;

    #[test]
    fn computes_network_throughput_accurately() {
        assert_eq!(compute_bytes_per_sec(1_500_000, 1500), 1_000_000);
        assert_eq!(compute_bytes_per_sec(500, 0), 0);
    }
}
