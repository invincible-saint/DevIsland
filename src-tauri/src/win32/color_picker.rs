use serde::Serialize;
use windows::Win32::Foundation::POINT;
use windows::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC, CLR_INVALID};
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ColorResult {
    pub hex: String,
    pub rgb: String,
    pub hsl: String,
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
    }
}

pub fn pick_screen_color() -> Result<ColorResult, String> {
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).map_err(|e| format!("Failed to read cursor position: {e}"))?;

        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return Err("Failed to acquire screen device context".to_string());
        }

        let pixel = GetPixel(hdc, pt.x, pt.y);
        let _ = ReleaseDC(None, hdc);

        if pixel.0 == CLR_INVALID {
            return Err(format!("Failed to sample screen pixel at ({}, {})", pt.x, pt.y));
        }

        let r = (pixel.0 & 0xFF) as u8;
        let g = ((pixel.0 >> 8) & 0xFF) as u8;
        let b = ((pixel.0 >> 16) & 0xFF) as u8;

        Ok(color_result_from_rgb(r, g, b))
    }
}

#[cfg(test)]
mod tests {
    use super::{color_result_from_rgb, ColorResult};

    #[test]
    fn converts_rgb_to_hex_rgb_and_hsl() {
        assert_eq!(
            color_result_from_rgb(30, 41, 59),
            ColorResult {
                hex: "#1E293B".to_string(),
                rgb: "rgb(30, 41, 59)".to_string(),
                hsl: "hsl(217, 33%, 17%)".to_string(),
            }
        );

        assert_eq!(
            color_result_from_rgb(0, 0, 0),
            ColorResult {
                hex: "#000000".to_string(),
                rgb: "rgb(0, 0, 0)".to_string(),
                hsl: "hsl(0, 0%, 0%)".to_string(),
            }
        );

        assert_eq!(
            color_result_from_rgb(255, 255, 255),
            ColorResult {
                hex: "#FFFFFF".to_string(),
                rgb: "rgb(255, 255, 255)".to_string(),
                hsl: "hsl(0, 0%, 100%)".to_string(),
            }
        );

        assert_eq!(
            color_result_from_rgb(255, 0, 0),
            ColorResult {
                hex: "#FF0000".to_string(),
                rgb: "rgb(255, 0, 0)".to_string(),
                hsl: "hsl(0, 100%, 50%)".to_string(),
            }
        );
    }
}
