use windows::core::{w, Interface};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, IDXGIAdapter3, DXGI_ADAPTER_FLAG_SOFTWARE,
    DXGI_MEMORY_SEGMENT_GROUP_LOCAL, DXGI_QUERY_VIDEO_MEMORY_INFO,
};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE,
};

const PDH_MORE_DATA_STATUS: u32 = 0x8000_07D2;

#[derive(Clone, Debug, Default)]
pub struct GpuStats {
    pub name: Option<String>,
    pub utilization_percent: Option<f32>,
    pub vram_used_bytes: u64,
    pub vram_total_bytes: u64,
}

fn query_dxgi_vram() -> (Option<String>, u64, u64) {
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return (None, 0, 0);
        };

        let mut best_name: Option<String> = None;
        let mut best_used: u64 = 0;
        let mut best_total: u64 = 0;
        let mut best_score: u64 = 0;

        let mut idx = 0u32;
        while let Ok(adapter1) = factory.EnumAdapters1(idx) {
            idx += 1;

            let Ok(desc) = adapter1.GetDesc1() else {
                continue;
            };

            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 || desc.VendorId == 0x1414 {
                continue;
            }

            let Ok(adapter3) = adapter1.cast::<IDXGIAdapter3>() else {
                continue;
            };

            let mut mem_info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
            if adapter3
                .QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut mem_info)
                .is_err()
            {
                continue;
            }

            let dedicated = desc.DedicatedVideoMemory as u64;
            let total = if dedicated > 0 {
                dedicated
            } else {
                mem_info.Budget
            };
            let score = dedicated.max(mem_info.Budget);

            if best_name.is_none() || score > best_score {
                let len = desc
                    .Description
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(desc.Description.len());
                let name = String::from_utf16_lossy(&desc.Description[..len])
                    .trim()
                    .to_string();

                best_score = score;
                best_name = if name.is_empty() { None } else { Some(name) };
                best_used = mem_info.CurrentUsage;
                best_total = total;
            }
        }

        (best_name, best_used, best_total)
    }
}

pub struct GpuSampler {
    query: Option<isize>,
    counter: Option<isize>,
}

impl GpuSampler {
    pub fn new() -> Self {
        unsafe {
            let mut query: isize = 0;
            if PdhOpenQueryW(None, 0, &mut query) != 0 {
                return Self {
                    query: None,
                    counter: None,
                };
            }

            let mut counter: isize = 0;
            let status = PdhAddEnglishCounterW(
                query,
                w!("\\GPU Engine(*engtype_3D)\\Utilization Percentage"),
                0,
                &mut counter,
            );

            if status != 0 {
                let _ = PdhCloseQuery(query);
                return Self {
                    query: None,
                    counter: None,
                };
            }

            // Prime the PDH rate counter
            let _ = PdhCollectQueryData(query);

            Self {
                query: Some(query),
                counter: Some(counter),
            }
        }
    }

    fn sample_utilization(&self) -> Option<f32> {
        let (Some(query), Some(counter)) = (self.query, self.counter) else {
            return None;
        };

        unsafe {
            if PdhCollectQueryData(query) != 0 {
                return None;
            }

            let mut buf_size: u32 = 0;
            let mut item_count: u32 = 0;
            let status = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut buf_size,
                &mut item_count,
                None,
            );

            if status != PDH_MORE_DATA_STATUS || buf_size == 0 {
                return None;
            }

            let mut buf = vec![0u8; buf_size as usize];
            let res = PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut buf_size,
                &mut item_count,
                Some(buf.as_mut_ptr().cast()),
            );

            if res != 0 || item_count == 0 {
                return None;
            }

            let items = std::slice::from_raw_parts(
                buf.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
                item_count as usize,
            );

            let mut total: f64 = 0.0;
            for item in items {
                if item.FmtValue.CStatus == 0 {
                    let v = item.FmtValue.Anonymous.doubleValue;
                    if v.is_finite() && v > 0.0 {
                        total += v;
                    }
                }
            }

            Some(clamp_percentage(total))
        }
    }

    pub fn sample(&self) -> GpuStats {
        let (name, vram_used_bytes, vram_total_bytes) = query_dxgi_vram();
        let utilization_percent = self.sample_utilization();
        GpuStats {
            name,
            utilization_percent,
            vram_used_bytes,
            vram_total_bytes,
        }
    }
}

impl Drop for GpuSampler {
    fn drop(&mut self) {
        if let Some(query) = self.query.take() {
            unsafe {
                let _ = PdhCloseQuery(query);
            }
        }
    }
}

pub fn clamp_percentage(val: f64) -> f32 {
    if !val.is_finite() {
        return 0.0;
    }
    val.clamp(0.0, 100.0) as f32
}

#[cfg(test)]
mod tests {
    use super::clamp_percentage;

    #[test]
    fn clamps_gpu_utilization_to_valid_range() {
        assert_eq!(clamp_percentage(-4.0), 0.0);
        assert_eq!(clamp_percentage(42.5), 42.5);
        assert_eq!(clamp_percentage(135.2), 100.0);
        assert_eq!(clamp_percentage(f64::NAN), 0.0);
    }
}
