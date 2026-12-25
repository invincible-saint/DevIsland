use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC, CLR_INVALID};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_ESCAPE, VK_LBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetCursorPos, PeekMessageW, SetWindowsHookExW,
    TranslateMessage, UnhookWindowsHookEx, HHOOK, MSG, MSLLHOOKSTRUCT, PM_REMOVE, WH_MOUSE_LL,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONDOWN,
};

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ColorResult {
    pub hex: String,
    pub rgb: String,
    pub hsl: String,
    pub tailwind: String,
}

const TAILWIND_PALETTE: &[(&str, (u8, u8, u8))] = &[
    ("black", (0, 0, 0)),
    ("white", (255, 255, 255)),
    ("slate-50", (248, 250, 252)),
    ("slate-100", (241, 245, 249)),
    ("slate-200", (226, 232, 240)),
    ("slate-300", (203, 213, 225)),
    ("slate-400", (148, 163, 184)),
    ("slate-500", (100, 116, 139)),
    ("slate-600", (71, 85, 105)),
    ("slate-700", (51, 65, 85)),
    ("slate-800", (30, 41, 59)),
    ("slate-900", (15, 23, 42)),
    ("slate-950", (2, 6, 23)),
    ("gray-50", (249, 250, 251)),
    ("gray-100", (243, 244, 246)),
    ("gray-200", (229, 231, 235)),
    ("gray-300", (209, 213, 219)),
    ("gray-400", (156, 163, 175)),
    ("gray-500", (107, 114, 128)),
    ("gray-600", (75, 85, 99)),
    ("gray-700", (55, 65, 81)),
    ("gray-800", (31, 41, 55)),
    ("gray-900", (17, 24, 39)),
    ("gray-950", (3, 7, 18)),
    ("zinc-50", (250, 250, 250)),
    ("zinc-100", (244, 244, 245)),
    ("zinc-200", (228, 228, 231)),
    ("zinc-300", (212, 212, 216)),
    ("zinc-400", (161, 161, 170)),
    ("zinc-500", (113, 113, 122)),
    ("zinc-600", (82, 82, 91)),
    ("zinc-700", (63, 63, 70)),
    ("zinc-800", (39, 39, 42)),
    ("zinc-900", (24, 24, 27)),
    ("zinc-950", (9, 9, 11)),
    ("neutral-50", (250, 250, 250)),
    ("neutral-100", (245, 245, 245)),
    ("neutral-200", (229, 229, 229)),
    ("neutral-300", (212, 212, 212)),
    ("neutral-400", (163, 163, 163)),
    ("neutral-500", (115, 115, 115)),
    ("neutral-600", (82, 82, 82)),
    ("neutral-700", (64, 64, 64)),
    ("neutral-800", (38, 38, 38)),
    ("neutral-900", (23, 23, 23)),
    ("neutral-950", (10, 10, 10)),
    ("stone-50", (250, 250, 249)),
    ("stone-100", (245, 245, 244)),
    ("stone-200", (231, 229, 228)),
    ("stone-300", (214, 211, 209)),
    ("stone-400", (168, 162, 158)),
    ("stone-500", (120, 113, 108)),
    ("stone-600", (87, 83, 78)),
    ("stone-700", (68, 64, 60)),
    ("stone-800", (41, 37, 36)),
    ("stone-900", (28, 25, 23)),
    ("stone-950", (12, 10, 9)),
    ("red-50", (254, 242, 242)),
    ("red-100", (254, 226, 226)),
    ("red-200", (254, 202, 202)),
    ("red-300", (252, 165, 165)),
    ("red-400", (248, 113, 113)),
    ("red-500", (239, 68, 68)),
    ("red-600", (220, 38, 38)),
    ("red-700", (185, 28, 28)),
    ("red-800", (153, 27, 27)),
    ("red-900", (127, 29, 29)),
    ("red-950", (69, 10, 10)),
    ("orange-50", (255, 247, 237)),
    ("orange-100", (255, 237, 213)),
    ("orange-200", (254, 215, 170)),
    ("orange-300", (253, 186, 116)),
    ("orange-400", (251, 146, 60)),
    ("orange-500", (249, 115, 22)),
    ("orange-600", (234, 88, 12)),
    ("orange-700", (194, 65, 12)),
    ("orange-800", (154, 52, 18)),
    ("orange-900", (124, 45, 18)),
    ("orange-950", (67, 20, 7)),
    ("amber-50", (255, 251, 235)),
    ("amber-100", (254, 243, 199)),
    ("amber-200", (253, 230, 138)),
    ("amber-300", (252, 211, 77)),
    ("amber-400", (251, 191, 36)),
    ("amber-500", (245, 158, 11)),
    ("amber-600", (217, 119, 6)),
    ("amber-700", (180, 83, 9)),
    ("amber-800", (146, 64, 14)),
    ("amber-900", (120, 53, 15)),
    ("amber-950", (69, 26, 3)),
    ("yellow-50", (254, 252, 232)),
    ("yellow-100", (254, 249, 195)),
    ("yellow-200", (254, 240, 138)),
    ("yellow-300", (253, 224, 71)),
    ("yellow-400", (250, 204, 21)),
    ("yellow-500", (234, 179, 8)),
    ("yellow-600", (202, 138, 4)),
    ("yellow-700", (161, 98, 7)),
    ("yellow-800", (133, 77, 14)),
    ("yellow-900", (113, 63, 18)),
    ("yellow-950", (66, 32, 6)),
    ("lime-50", (247, 254, 231)),
    ("lime-100", (236, 252, 203)),
    ("lime-200", (217, 249, 157)),
    ("lime-300", (190, 242, 100)),
    ("lime-400", (163, 230, 53)),
    ("lime-500", (132, 204, 22)),
    ("lime-600", (101, 163, 13)),
    ("lime-700", (77, 124, 15)),
    ("lime-800", (63, 98, 18)),
    ("lime-900", (54, 83, 20)),
    ("lime-950", (26, 46, 5)),
    ("green-50", (240, 253, 244)),
    ("green-100", (220, 252, 231)),
    ("green-200", (187, 247, 208)),
    ("green-300", (134, 239, 172)),
    ("green-400", (74, 222, 128)),
    ("green-500", (34, 197, 94)),
    ("green-600", (22, 163, 74)),
    ("green-700", (21, 128, 61)),
    ("green-800", (22, 101, 52)),
    ("green-900", (20, 83, 45)),
    ("green-950", (5, 46, 22)),
    ("emerald-50", (236, 253, 245)),
    ("emerald-100", (209, 250, 229)),
    ("emerald-200", (167, 243, 208)),
    ("emerald-300", (110, 231, 183)),
    ("emerald-400", (52, 211, 153)),
    ("emerald-500", (16, 185, 129)),
    ("emerald-600", (5, 150, 105)),
    ("emerald-700", (4, 120, 87)),
    ("emerald-800", (6, 95, 70)),
    ("emerald-900", (6, 78, 59)),
    ("emerald-950", (2, 44, 34)),
    ("teal-50", (240, 253, 250)),
    ("teal-100", (204, 251, 241)),
    ("teal-200", (153, 246, 228)),
    ("teal-300", (94, 234, 212)),
    ("teal-400", (45, 212, 191)),
    ("teal-500", (20, 184, 166)),
    ("teal-600", (13, 148, 136)),
    ("teal-700", (15, 118, 110)),
    ("teal-800", (17, 94, 89)),
    ("teal-900", (19, 78, 74)),
    ("teal-950", (4, 47, 46)),
    ("cyan-50", (236, 254, 255)),
    ("cyan-100", (207, 250, 254)),
    ("cyan-200", (165, 243, 252)),
    ("cyan-300", (103, 232, 249)),
    ("cyan-400", (34, 211, 238)),
    ("cyan-500", (6, 182, 212)),
    ("cyan-600", (8, 145, 178)),
    ("cyan-700", (14, 116, 144)),
    ("cyan-800", (21, 94, 117)),
    ("cyan-900", (22, 78, 99)),
    ("cyan-950", (8, 51, 68)),
    ("sky-50", (240, 249, 255)),
    ("sky-100", (224, 242, 254)),
    ("sky-200", (186, 230, 253)),
    ("sky-300", (125, 211, 252)),
    ("sky-400", (56, 189, 248)),
    ("sky-500", (14, 165, 233)),
    ("sky-600", (2, 132, 199)),
    ("sky-700", (3, 105, 161)),
    ("sky-800", (7, 89, 133)),
    ("sky-900", (12, 74, 110)),
    ("sky-950", (8, 47, 73)),
    ("blue-50", (239, 246, 255)),
    ("blue-100", (219, 234, 254)),
    ("blue-200", (191, 219, 254)),
    ("blue-300", (147, 197, 253)),
    ("blue-400", (96, 165, 250)),
    ("blue-500", (59, 130, 246)),
    ("blue-600", (37, 99, 235)),
    ("blue-700", (29, 78, 216)),
    ("blue-800", (30, 64, 175)),
    ("blue-900", (30, 58, 138)),
    ("blue-950", (23, 37, 84)),
    ("indigo-50", (238, 242, 255)),
    ("indigo-100", (224, 231, 255)),
    ("indigo-200", (199, 210, 254)),
    ("indigo-300", (165, 180, 252)),
    ("indigo-400", (129, 140, 248)),
    ("indigo-500", (99, 102, 241)),
    ("indigo-600", (79, 70, 229)),
    ("indigo-700", (67, 56, 202)),
    ("indigo-800", (55, 48, 163)),
    ("indigo-900", (49, 46, 129)),
    ("indigo-950", (30, 27, 75)),
    ("violet-50", (245, 243, 255)),
    ("violet-100", (237, 233, 254)),
    ("violet-200", (221, 214, 254)),
    ("violet-300", (196, 181, 253)),
    ("violet-400", (167, 139, 250)),
    ("violet-500", (139, 92, 246)),
    ("violet-600", (124, 58, 237)),
    ("violet-700", (109, 40, 217)),
    ("violet-800", (91, 33, 182)),
    ("violet-900", (76, 29, 149)),
    ("violet-950", (46, 16, 101)),
    ("purple-50", (250, 245, 255)),
    ("purple-100", (243, 232, 255)),
    ("purple-200", (233, 213, 255)),
    ("purple-300", (216, 180, 254)),
    ("purple-400", (192, 132, 252)),
    ("purple-500", (168, 85, 247)),
    ("purple-600", (147, 51, 234)),
    ("purple-700", (126, 34, 206)),
    ("purple-800", (107, 33, 168)),
    ("purple-900", (88, 28, 135)),
    ("purple-950", (59, 7, 100)),
    ("fuchsia-50", (253, 244, 255)),
    ("fuchsia-100", (250, 232, 255)),
    ("fuchsia-200", (245, 208, 254)),
    ("fuchsia-300", (240, 171, 252)),
    ("fuchsia-400", (232, 121, 249)),
    ("fuchsia-500", (217, 70, 239)),
    ("fuchsia-600", (192, 38, 211)),
    ("fuchsia-700", (162, 28, 175)),
    ("fuchsia-800", (134, 25, 143)),
    ("fuchsia-900", (112, 26, 117)),
    ("fuchsia-950", (74, 4, 78)),
    ("pink-50", (253, 242, 248)),
    ("pink-100", (252, 231, 243)),
    ("pink-200", (251, 207, 232)),
    ("pink-300", (249, 168, 212)),
    ("pink-400", (244, 114, 182)),
    ("pink-500", (236, 72, 153)),
    ("pink-600", (219, 39, 119)),
    ("pink-700", (190, 24, 93)),
    ("pink-800", (157, 23, 77)),
    ("pink-900", (131, 24, 67)),
    ("pink-950", (80, 7, 36)),
    ("rose-50", (255, 241, 242)),
    ("rose-100", (255, 228, 230)),
    ("rose-200", (254, 205, 211)),
    ("rose-300", (253, 164, 175)),
    ("rose-400", (251, 113, 133)),
    ("rose-500", (244, 63, 94)),
    ("rose-600", (225, 29, 72)),
    ("rose-700", (190, 18, 60)),
    ("rose-800", (159, 18, 57)),
    ("rose-900", (136, 19, 55)),
    ("rose-950", (76, 5, 25)),
];

pub fn nearest_tailwind_color(r: u8, g: u8, b: u8) -> &'static str {
    let mut best_name = "slate-500";
    let mut best_dist = f64::INFINITY;

    for &(name, (tr, tg, tb)) in TAILWIND_PALETTE {
        let r_mean = (f64::from(r) + f64::from(tr)) / 2.0;
        let dr = f64::from(r) - f64::from(tr);
        let dg = f64::from(g) - f64::from(tg);
        let db = f64::from(b) - f64::from(tb);
        let dist = (2.0 + r_mean / 256.0) * dr * dr
            + 4.0 * dg * dg
            + (2.0 + (255.0 - r_mean) / 256.0) * db * db;

        if dist < best_dist {
            best_dist = dist;
            best_name = name;
        }
    }

    best_name
}

pub fn color_result_from_rgb(r: u8, g: u8, b: u8) -> ColorResult {
    let rf = f64::from(r) / 255.0;
    let gf = f64::from(g) / 255.0;
    let bf = f64::from(b) / 255.0;

    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let delta = max - min;

    let l = (max + min) / 2.0;

    let (h_deg, s) = if delta.abs() < f64::EPSILON {
        (0.0, 0.0)
    } else {
        let s_val = delta / (1.0 - (2.0 * l - 1.0).abs());
        let mut hue = if (max - rf).abs() < f64::EPSILON {
            ((gf - bf) / delta) % 6.0
        } else if (max - gf).abs() < f64::EPSILON {
            (bf - rf) / delta + 2.0
        } else {
            (rf - gf) / delta + 4.0
        };
        hue *= 60.0;
        if hue < 0.0 {
            hue += 360.0;
        }
        (hue, s_val)
    };

    let h_round = h_deg.round() as u16 % 360;
    let s_round = (s * 100.0).round() as u8;
    let l_round = (l * 100.0).round() as u8;

    ColorResult {
        hex: format!("#{r:02X}{g:02X}{b:02X}"),
        rgb: format!("rgb({r}, {g}, {b})"),
        hsl: format!("hsl({h_round}, {s_round}%, {l_round}%)"),
        tailwind: nearest_tailwind_color(r, g, b).to_string(),
    }
}

pub fn sample_pixel_at(x: i32, y: i32) -> Result<ColorResult, String> {
    unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return Err("Failed to acquire screen device context".to_string());
        }

        let pixel = GetPixel(hdc, x, y);
        let _ = ReleaseDC(None, hdc);

        if pixel.0 == CLR_INVALID {
            return Err(format!("Failed to sample screen pixel at ({x}, {y})"));
        }

        let r = (pixel.0 & 0xFF) as u8;
        let g = ((pixel.0 >> 8) & 0xFF) as u8;
        let b = ((pixel.0 >> 16) & 0xFF) as u8;

        Ok(color_result_from_rgb(r, g, b))
    }
}

pub fn pick_screen_color() -> Result<ColorResult, String> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).map_err(|e| format!("Failed to read cursor position: {e}"))?;
        sample_pixel_at(pt.x, pt.y)
    }
}

static PICK_DOWN_CAPTURED: AtomicBool = AtomicBool::new(false);
static PICK_DONE: AtomicBool = AtomicBool::new(false);
static PICK_CANCELLED: AtomicBool = AtomicBool::new(false);
static PICK_CLICK_X: AtomicI32 = AtomicI32::new(0);
static PICK_CLICK_Y: AtomicI32 = AtomicI32::new(0);

unsafe extern "system" fn mouse_pick_hook_proc(
    code: i32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if code >= 0 && lparam.0 != 0 {
        let msg = wparam.0 as u32;
        let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);

        match msg {
            WM_MOUSEMOVE => {}
            WM_LBUTTONDOWN => {
                if !PICK_DOWN_CAPTURED.swap(true, Ordering::SeqCst) {
                    PICK_CLICK_X.store(info.pt.x, Ordering::SeqCst);
                    PICK_CLICK_Y.store(info.pt.y, Ordering::SeqCst);
                }
                return LRESULT(1);
            }
            WM_LBUTTONUP => {
                if PICK_DOWN_CAPTURED.load(Ordering::SeqCst) {
                    PICK_DONE.store(true, Ordering::SeqCst);
                    return LRESULT(1);
                }
            }
            WM_RBUTTONDOWN => {
                PICK_CANCELLED.store(true, Ordering::SeqCst);
                return LRESULT(1);
            }
            _ => {}
        }
    }

    CallNextHookEx(None, code, wparam, lparam)
}

struct HookGuard(HHOOK);

impl Drop for HookGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = UnhookWindowsHookEx(self.0);
        }
    }
}

fn is_vk_down(vk: u16) -> bool {
    unsafe { (GetAsyncKeyState(i32::from(vk)) as u16 & 0x8000) != 0 }
}

/// Waits for the user to click anywhere on screen, emits live color previews while
/// moving, swallows the target click via WH_MOUSE_LL so underlying UI isn't triggered,
/// and returns the sampled ColorResult. Esc or Right-Click cancels.
pub fn pick_color_on_click(app: &AppHandle) -> Result<ColorResult, String> {
    // Wait briefly for the button click that activated "Pick on Screen" to be released
    let release_deadline = Instant::now() + Duration::from_millis(500);
    while is_vk_down(VK_LBUTTON.0) && Instant::now() < release_deadline {
        std::thread::sleep(Duration::from_millis(12));
    }

    PICK_DOWN_CAPTURED.store(false, Ordering::SeqCst);
    PICK_DONE.store(false, Ordering::SeqCst);
    PICK_CANCELLED.store(false, Ordering::SeqCst);

    let hook = unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_pick_hook_proc), None, 0) };

    let mut last_preview_at = Instant::now() - Duration::from_millis(100);
    let mut last_pt = (i32::MIN, i32::MIN);
    let mut captured_color: Option<ColorResult> = None;

    if let Ok(hhook) = hook {
        let _guard = HookGuard(hhook);
        let mut msg = MSG::default();

        loop {
            unsafe {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }

            if is_vk_down(VK_ESCAPE.0) || PICK_CANCELLED.load(Ordering::SeqCst) {
                return Err("Color pick cancelled".to_string());
            }

            if PICK_DOWN_CAPTURED.load(Ordering::SeqCst) && captured_color.is_none() {
                let x = PICK_CLICK_X.load(Ordering::SeqCst);
                let y = PICK_CLICK_Y.load(Ordering::SeqCst);
                captured_color = Some(sample_pixel_at(x, y)?);
            }

            if PICK_DONE.load(Ordering::SeqCst) {
                if let Some(color) = captured_color {
                    return Ok(color);
                }
                let x = PICK_CLICK_X.load(Ordering::SeqCst);
                let y = PICK_CLICK_Y.load(Ordering::SeqCst);
                return sample_pixel_at(x, y);
            }

            if last_preview_at.elapsed() >= Duration::from_millis(45) {
                last_preview_at = Instant::now();
                let mut pt = POINT::default();
                if unsafe { GetCursorPos(&mut pt) }.is_ok() && (pt.x, pt.y) != last_pt {
                    last_pt = (pt.x, pt.y);
                    if let Ok(preview) = sample_pixel_at(pt.x, pt.y) {
                        let _ = app.emit("island://color-preview", preview);
                    }
                }
            }

            std::thread::sleep(Duration::from_millis(12));
        }
    }

    // Fallback polling if WH_MOUSE_LL could not be installed
    let mut was_down = is_vk_down(VK_LBUTTON.0);
    loop {
        if is_vk_down(VK_ESCAPE.0) || is_vk_down(VK_RBUTTON.0) {
            return Err("Color pick cancelled".to_string());
        }

        let is_down = is_vk_down(VK_LBUTTON.0);
        if is_down && !was_down {
            return pick_screen_color();
        }
        was_down = is_down;

        if last_preview_at.elapsed() >= Duration::from_millis(45) {
            last_preview_at = Instant::now();
            if let Ok(preview) = pick_screen_color() {
                let _ = app.emit("island://color-preview", preview);
            }
        }

        std::thread::sleep(Duration::from_millis(15));
    }
}

#[cfg(test)]
mod tests {
    use super::{color_result_from_rgb, nearest_tailwind_color, ColorResult};

    #[test]
    fn converts_rgb_to_hex_rgb_hsl_and_tailwind() {
        assert_eq!(
            color_result_from_rgb(30, 41, 59),
            ColorResult {
                hex: "#1E293B".to_string(),
                rgb: "rgb(30, 41, 59)".to_string(),
                hsl: "hsl(217, 33%, 17%)".to_string(),
                tailwind: "slate-800".to_string(),
            }
        );

        assert_eq!(
            color_result_from_rgb(0, 0, 0),
            ColorResult {
                hex: "#000000".to_string(),
                rgb: "rgb(0, 0, 0)".to_string(),
                hsl: "hsl(0, 0%, 0%)".to_string(),
                tailwind: "black".to_string(),
            }
        );

        assert_eq!(
            color_result_from_rgb(255, 255, 255),
            ColorResult {
                hex: "#FFFFFF".to_string(),
                rgb: "rgb(255, 255, 255)".to_string(),
                hsl: "hsl(0, 0%, 100%)".to_string(),
                tailwind: "white".to_string(),
            }
        );

        assert_eq!(nearest_tailwind_color(14, 165, 233), "sky-500");
        assert_eq!(nearest_tailwind_color(239, 68, 68), "red-500");
    }
}
