use std::ffi::c_void;
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, IsWindow,
    SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST,
    SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_APPWINDOW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

use super::fullscreen::is_fullscreen_active;

const TOP_OFFSET_LOGICAL_PX: f64 = 8.0;
const PILL_DOM_TOP_PADDING_PX: f64 = 6.0;

static ISLAND_HWND: AtomicIsize = AtomicIsize::new(0);
static PREVIOUS_FOREGROUND_HWND: AtomicIsize = AtomicIsize::new(0);
static PILL_WIDTH_LOGICAL: AtomicU32 = AtomicU32::new(160);
static PILL_HEIGHT_LOGICAL: AtomicU32 = AtomicU32::new(32);
static CURSOR_INSIDE_PILL: AtomicBool = AtomicBool::new(false);

fn to_hwnd(raw: isize) -> HWND {
    HWND(raw as *mut c_void)
}

pub fn register_island_hwnd(raw_hwnd: isize) {
    ISLAND_HWND.store(raw_hwnd, Ordering::SeqCst);
}

pub fn island_hwnd_raw() -> isize {
    ISLAND_HWND.load(Ordering::SeqCst)
}

/// Captures the currently focused external window before DevIsland takes focus.
pub fn capture_previous_foreground() {
    let island = island_hwnd_raw();
    unsafe {
        let fg = GetForegroundWindow();
        let fg_raw = fg.0 as isize;
        if fg_raw != 0 && fg_raw != island {
            PREVIOUS_FOREGROUND_HWND.store(fg_raw, Ordering::SeqCst);
        }
    }
}

/// Applies WS_EX_TOOLWINDOW (hiding from taskbar & Alt-Tab), WS_EX_LAYERED,
/// WS_EX_NOACTIVATE (Smart Focus Protection), and enforces HWND_TOPMOST.
pub fn apply_island_window_styles(raw_hwnd: isize) -> Result<(), String> {
    register_island_hwnd(raw_hwnd);
    let hwnd = to_hwnd(raw_hwnd);

    unsafe {
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_style = (current_style & !(WS_EX_APPWINDOW.0 as isize))
            | (WS_EX_TOOLWINDOW.0 as isize)
            | (WS_EX_LAYERED.0 as isize)
            | (WS_EX_NOACTIVATE.0 as isize)
            | (WS_EX_TRANSPARENT.0 as isize);

        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);

        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
        .map_err(|e| format!("Failed to enforce HWND_TOPMOST: {e}"))?;
    }

    Ok(())
}

/// Computes DPI-scaled physical dimensions and top-center coordinates on a monitor rect.
pub fn compute_top_center_rect(
    monitor_left: i32,
    monitor_top: i32,
    monitor_right: i32,
    logical_width: f64,
    logical_height: f64,
    dpi: u32,
) -> (i32, i32, i32, i32) {
    let scale = if dpi == 0 { 1.0 } else { f64::from(dpi) / 96.0 };
    let phys_width = (logical_width * scale).round().max(1.0) as i32;
    let phys_height = (logical_height * scale).round().max(1.0) as i32;
    let monitor_width = (monitor_right - monitor_left).max(phys_width);
    let x = monitor_left + (monitor_width - phys_width) / 2;
    let y = monitor_top + (TOP_OFFSET_LOGICAL_PX * scale).round() as i32;
    (x, y, phys_width, phys_height)
}

/// Resizes and anchors the island window at top-center of the primary monitor (DPI-aware).
pub fn position_and_resize_island(
    raw_hwnd: isize,
    logical_width: f64,
    logical_height: f64,
) -> Result<(), String> {
    let hwnd = to_hwnd(raw_hwnd);

    unsafe {
        let dpi = GetDpiForWindow(hwnd);
        let hmonitor = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut monitor_info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT::default(),
            rcWork: RECT::default(),
            dwFlags: 0,
        };

        if !GetMonitorInfoW(hmonitor, &mut monitor_info).as_bool() {
            return Err("Failed to query primary monitor info".to_string());
        }

        let (x, y, phys_w, phys_h) = compute_top_center_rect(
            monitor_info.rcMonitor.left,
            monitor_info.rcMonitor.top,
            monitor_info.rcMonitor.right,
            logical_width,
            logical_height,
            dpi,
        );

        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x,
            y,
            phys_w,
            phys_h,
            SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
        .map_err(|e| format!("Failed to position island window: {e}"))?;
    }

    Ok(())
}

/// Toggles WS_EX_TRANSPARENT on the island window so transparent margins pass clicks through.
pub fn set_click_through(raw_hwnd: isize, ignore: bool) -> Result<(), String> {
    let hwnd = to_hwnd(raw_hwnd);

    unsafe {
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let transparent_bit = WS_EX_TRANSPARENT.0 as isize;
        let new_style = if ignore {
            current_style | transparent_bit
        } else {
            current_style & !transparent_bit
        };

        if new_style != current_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            )
            .map_err(|e| format!("Failed to update click-through style: {e}"))?;
        }
    }

    Ok(())
}

pub fn update_pill_bounds(width_logical: u32, height_logical: u32) {
    PILL_WIDTH_LOGICAL.store(width_logical.max(40), Ordering::SeqCst);
    PILL_HEIGHT_LOGICAL.store(height_logical.max(20), Ordering::SeqCst);
}

pub fn is_cursor_inside_pill_rect(
    cursor_x: i32,
    cursor_y: i32,
    win_rect: RECT,
    pill_width_logical: u32,
    pill_height_logical: u32,
    dpi: u32,
) -> bool {
    let scale = if dpi == 0 { 1.0 } else { f64::from(dpi) / 96.0 };
    let pill_w = (f64::from(pill_width_logical) * scale).round() as i32;
    let pill_h = (f64::from(pill_height_logical) * scale).round() as i32;
    let top_pad = (PILL_DOM_TOP_PADDING_PX * scale).round() as i32;

    let center_x = (win_rect.left + win_rect.right) / 2;
    let left = center_x - (pill_w / 2);
    let right = left + pill_w;
    let top = win_rect.top + top_pad;
    let bottom = top + pill_h;

    cursor_x >= left && cursor_x <= right && cursor_y >= top && cursor_y <= bottom
}

/// Polls cursor position so WS_EX_TRANSPARENT is disabled whenever the pointer
/// enters the visible pill area (enabling hover and click events in WebView2)
/// and re-enabled as soon as it leaves into the transparent margin.
pub fn spawn_cursor_hit_tester(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(35));

            let raw_hwnd = island_hwnd_raw();
            if raw_hwnd == 0 {
                continue;
            }

            if is_fullscreen_active() {
                if CURSOR_INSIDE_PILL.swap(false, Ordering::SeqCst) {
                    let _ = set_click_through(raw_hwnd, true);
                    let _ = app.emit("island://cursor-hover", false);
                }
                continue;
            }

            let hwnd = to_hwnd(raw_hwnd);
            let inside = unsafe {
                let mut pt = POINT::default();
                let mut win_rect = RECT::default();
                if GetCursorPos(&mut pt).is_err() || GetWindowRect(hwnd, &mut win_rect).is_err() {
                    false
                } else {
                    let dpi = GetDpiForWindow(hwnd);
                    let pw = PILL_WIDTH_LOGICAL.load(Ordering::SeqCst);
                    let ph = PILL_HEIGHT_LOGICAL.load(Ordering::SeqCst);
                    is_cursor_inside_pill_rect(pt.x, pt.y, win_rect, pw, ph, dpi)
                }
            };

            let prev = CURSOR_INSIDE_PILL.load(Ordering::SeqCst);
            if inside != prev {
                CURSOR_INSIDE_PILL.store(inside, Ordering::SeqCst);
                let _ = set_click_through(raw_hwnd, !inside);
                let _ = app.emit("island://cursor-hover", inside);
            }
        }
    });
}

/// Captures the external foreground window, clears WS_EX_NOACTIVATE & WS_EX_TRANSPARENT,
/// and focuses the island when entering the expanded workspace.
pub fn focus_island(raw_hwnd: isize) -> Result<(), String> {
    capture_previous_foreground();
    let hwnd = to_hwnd(raw_hwnd);

    unsafe {
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_style = current_style
            & !(WS_EX_NOACTIVATE.0 as isize)
            & !(WS_EX_TRANSPARENT.0 as isize);

        if new_style != current_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            )
            .map_err(|e| format!("Failed to prepare island focus style: {e}"))?;
        }

        let _ = SetForegroundWindow(hwnd);
    }

    Ok(())
}

/// Re-applies WS_EX_NOACTIVATE, updates click-through, and restores focus to the
/// previously active external foreground window.
pub fn hide_island(raw_hwnd: isize) -> Result<(), String> {
    let hwnd = to_hwnd(raw_hwnd);
    unsafe {
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let new_style = current_style | (WS_EX_NOACTIVATE.0 as isize);
        if new_style != current_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    let cursor_inside = CURSOR_INSIDE_PILL.load(Ordering::SeqCst);
    set_click_through(raw_hwnd, !cursor_inside)?;

    let prev = PREVIOUS_FOREGROUND_HWND.swap(0, Ordering::SeqCst);
    if prev != 0 && prev != raw_hwnd {
        let prev_hwnd = to_hwnd(prev);
        unsafe {
            if IsWindow(prev_hwnd).as_bool() {
                let _ = SetForegroundWindow(prev_hwnd);
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{compute_top_center_rect, is_cursor_inside_pill_rect};
    use windows::Win32::Foundation::RECT;

    #[test]
    fn centers_window_at_100_percent_dpi() {
        let (x, y, w, h) = compute_top_center_rect(0, 0, 1920, 500.0, 340.0, 96);
        assert_eq!(w, 500);
        assert_eq!(h, 340);
        assert_eq!(x, 710);
        assert_eq!(y, 8);
    }

    #[test]
    fn scales_dimensions_and_offset_at_150_percent_dpi() {
        let (x, y, w, h) = compute_top_center_rect(0, 0, 3840, 500.0, 340.0, 144);
        assert_eq!(w, 750);
        assert_eq!(h, 510);
        assert_eq!(x, 1545);
        assert_eq!(y, 12);
    }

    #[test]
    fn hit_tests_centered_pill_bounds_correctly() {
        let win = RECT {
            left: 710,
            top: 8,
            right: 1210,
            bottom: 348,
        };
        // Center X = 960, Dormant 160x32 -> [880..1040, 14..46]
        assert!(is_cursor_inside_pill_rect(960, 24, win, 160, 32, 96));
        assert!(!is_cursor_inside_pill_rect(800, 24, win, 160, 32, 96));
        assert!(!is_cursor_inside_pill_rect(960, 100, win, 160, 32, 96));
    }
}
