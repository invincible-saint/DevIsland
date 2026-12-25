use std::mem::size_of;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowRect, IsIconic,
};

use super::window::island_hwnd_raw;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullscreenChangedPayload {
    pub is_fullscreen: bool,
}

const IGNORED_SHELL_CLASSES: &[&str] = &["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

pub fn is_rect_fullscreen(win: RECT, mon: RECT) -> bool {
    win.left <= mon.left
        && win.top <= mon.top
        && win.right >= mon.right
        && win.bottom >= mon.bottom
}

fn check_foreground_fullscreen() -> bool {
    let island = island_hwnd_raw();

    unsafe {
        let fg = GetForegroundWindow();
        let fg_raw = fg.0 as isize;
        if fg_raw == 0 || fg_raw == island || IsIconic(fg).as_bool() {
            return false;
        }

        let mut class_buf = [0u16; 128];
        let len = GetClassNameW(fg, &mut class_buf);
        if len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
            if IGNORED_SHELL_CLASSES.contains(&class_name.as_str()) {
                return false;
            }
        }

        let mut win_rect = RECT::default();
        if GetWindowRect(fg, &mut win_rect).is_err() {
            return false;
        }

        let hmonitor = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mon_info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT::default(),
            rcWork: RECT::default(),
            dwFlags: 0,
        };
        if !GetMonitorInfoW(hmonitor, &mut mon_info).as_bool() {
            return false;
        }

        is_rect_fullscreen(win_rect, mon_info.rcMonitor)
    }
}

static FULLSCREEN_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn is_fullscreen_active() -> bool {
    FULLSCREEN_ACTIVE.load(Ordering::SeqCst)
}

pub fn spawn_fullscreen_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_state = false;
        let mut interval = tokio::time::interval(Duration::from_millis(500));

        loop {
            interval.tick().await;
            let current = check_foreground_fullscreen();
            FULLSCREEN_ACTIVE.store(current, Ordering::SeqCst);
            if current != last_state {
                last_state = current;
                let _ = app.emit(
                    "island://fullscreen-changed",
                    FullscreenChangedPayload {
                        is_fullscreen: current,
                    },
                );
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::is_rect_fullscreen;
    use windows::Win32::Foundation::RECT;

    #[test]
    fn detects_exact_and_borderless_fullscreen() {
        let mon = RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(is_rect_fullscreen(mon, mon));
        assert!(is_rect_fullscreen(
            RECT {
                left: -1,
                top: 0,
                right: 1921,
                bottom: 1080,
            },
            mon
        ));
        assert!(!is_rect_fullscreen(
            RECT {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1040,
            },
            mon
        ));
    }
}
