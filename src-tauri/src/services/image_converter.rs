use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};

use image::codecs::avif::AvifEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::codecs::webp::WebPEncoder;
use image::ImageReader;
use serde::{Deserialize, Serialize};

const MAX_DROPPED_TEXT_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    Webp,
    Avif,
    Png,
    Jpg,
}

impl ImageFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Png => "png",
            Self::Jpg => "jpg",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub output_path: String,
    pub original_bytes: u64,
    pub converted_bytes: u64,
}

pub fn build_output_path(input: &Path, format: ImageFormat) -> PathBuf {
    let parent = input.parent().unwrap_or_else(|| Path::new("."));
    let stem = input
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "converted".to_string());
    let ext = format.extension();

    let mut candidate = parent.join(format!("{stem}.{ext}"));
    if candidate != input && !candidate.exists() {
        return candidate;
    }

    candidate = parent.join(format!("{stem}_converted.{ext}"));
    if !candidate.exists() {
        return candidate;
    }

    for idx in 1..1000u32 {
        let numbered = parent.join(format!("{stem}_converted_{idx}.{ext}"));
        if !numbered.exists() {
            return numbered;
        }
    }

    parent.join(format!("{stem}_converted.{ext}"))
}

pub fn convert_image(
    input_path: &str,
    format: ImageFormat,
    quality: u8,
) -> Result<ConvertResult, String> {
    let src = Path::new(input_path.trim());
    if !src.is_file() {
        return Err(format!("Source image file not found: {input_path}"));
    }

    let original_bytes = fs::metadata(src)
        .map_err(|e| format!("Failed to read source file metadata: {e}"))?
        .len();

    let img = ImageReader::open(src)
        .map_err(|e| format!("Failed to open image: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect image format: {e}"))?
        .decode()
        .map_err(|e| format!("Failed to decode image: {e}"))?;

    let out_path = build_output_path(src, format);
    let out_file =
        File::create(&out_path).map_err(|e| format!("Failed to create output file: {e}"))?;
    let writer = BufWriter::new(out_file);
    let clamped_quality = quality.clamp(1, 100);

    let encode_result = match format {
        ImageFormat::Png => {
            let encoder = PngEncoder::new(writer);
            img.write_with_encoder(encoder)
        }
        ImageFormat::Jpg => {
            let rgb = img.to_rgb8();
            let encoder = JpegEncoder::new_with_quality(writer, clamped_quality);
            rgb.write_with_encoder(encoder)
        }
        ImageFormat::Webp => {
            let encoder = WebPEncoder::new_lossless(writer);
            img.write_with_encoder(encoder)
        }
        ImageFormat::Avif => {
            let rgba = img.to_rgba8();
            let encoder = AvifEncoder::new_with_speed_quality(writer, 6, clamped_quality);
            rgba.write_with_encoder(encoder)
        }
    };

    if let Err(err) = encode_result {
        let _ = fs::remove_file(&out_path);
        return Err(format!("Failed to encode image: {err}"));
    }

    let converted_bytes = fs::metadata(&out_path)
        .map_err(|e| format!("Failed to read output file metadata: {e}"))?
        .len();

    Ok(ConvertResult {
        output_path: out_path.to_string_lossy().into_owned(),
        original_bytes,
        converted_bytes,
    })
}

pub fn read_dropped_text_file(path: &str) -> Result<String, String> {
    let src = Path::new(path.trim());
    if !src.is_file() {
        return Err(format!("Dropped file not found: {path}"));
    }

    let ext = src
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "json" && ext != "svg" {
        return Err(format!("Unsupported text drop extension: .{ext}"));
    }

    let size = fs::metadata(src)
        .map_err(|e| format!("Failed to read dropped file metadata: {e}"))?
        .len();
    if size > MAX_DROPPED_TEXT_BYTES {
        return Err("Dropped file exceeds 5 MB limit".to_string());
    }

    fs::read_to_string(src).map_err(|e| format!("Failed to read dropped file: {e}"))
}

#[cfg(test)]
mod tests {
    use super::{build_output_path, convert_image, read_dropped_text_file, ImageFormat};
    use image::{ImageBuffer, Rgba};
    use std::fs;
    use std::path::Path;

    #[test]
    fn builds_non_clobbering_output_paths() {
        let out = build_output_path(Path::new(r"C:\tmp\hero.png"), ImageFormat::Webp);
        assert_eq!(out, Path::new(r"C:\tmp\hero.webp"));
    }

    #[test]
    fn converts_png_to_webp_and_jpg_in_temp_dir() {
        let temp_dir = std::env::temp_dir().join("devisland_img_test");
        let _ = fs::create_dir_all(&temp_dir);
        let src = temp_dir.join("sample.png");

        let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_pixel(4, 4, Rgba([14, 165, 233, 255]));
        img.save(&src).expect("save sample png");

        let webp = convert_image(&src.to_string_lossy(), ImageFormat::Webp, 85)
            .expect("convert to webp");
        assert!(Path::new(&webp.output_path).exists());
        assert!(webp.converted_bytes > 0);

        let jpg = convert_image(&src.to_string_lossy(), ImageFormat::Jpg, 80)
            .expect("convert to jpg");
        assert!(Path::new(&jpg.output_path).exists());
        assert!(jpg.converted_bytes > 0);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn rejects_unsupported_dropped_text_extension() {
        let temp_dir = std::env::temp_dir().join("devisland_drop_test");
        let _ = fs::create_dir_all(&temp_dir);
        let exe = temp_dir.join("bad.exe");
        fs::write(&exe, b"noop").expect("write temp file");

        assert!(read_dropped_text_file(&exe.to_string_lossy()).is_err());

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
