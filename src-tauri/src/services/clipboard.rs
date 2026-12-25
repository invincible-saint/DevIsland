use std::ffi::c_void;
use std::ptr::copy_nonoverlapping;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::Win32::Foundation::{HANDLE, HGLOBAL};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, OpenClipboard,
    SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};

const CF_UNICODETEXT_FORMAT: u32 = 13;
const MAX_CLASSIFY_BYTES: usize = 256 * 1024;
const PREVIEW_MAX_CHARS: usize = 56;

static LAST_WRITTEN_TEXT: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn last_written_store() -> &'static Mutex<Option<String>> {
    LAST_WRITTEN_TEXT.get_or_init(|| Mutex::new(None))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ClipboardKind {
    Json,
    Jwt,
    Base64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardDetectedPayload {
    pub kind: ClipboardKind,
    pub preview: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardChangedPayload {
    pub text: String,
    pub kind: &'static str,
    pub preview: String,
    pub timestamp: u64,
}

struct ClipboardGuard;

impl ClipboardGuard {
    fn open() -> Result<Self, String> {
        unsafe {
            OpenClipboard(None).map_err(|e| format!("Failed to open clipboard: {e}"))?;
        }
        Ok(Self)
    }
}

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

pub fn get_clipboard_text() -> Result<String, String> {
    let _guard = ClipboardGuard::open()?;

    unsafe {
        let handle = match GetClipboardData(CF_UNICODETEXT_FORMAT) {
            Ok(h) => h,
            Err(_) => return Ok(String::new()),
        };

        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            return Ok(String::new());
        }

        let byte_size = GlobalSize(hglobal);
        let max_units = byte_size / std::mem::size_of::<u16>();
        let slice = std::slice::from_raw_parts(ptr, max_units);
        let nul_pos = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        let text = String::from_utf16_lossy(&slice[..nul_pos]);

        let _ = GlobalUnlock(hglobal);
        Ok(text)
    }
}

pub fn set_clipboard_text(text: &str) -> Result<(), String> {
    if let Ok(mut last) = last_written_store().lock() {
        *last = Some(text.to_string());
    }

    let _guard = ClipboardGuard::open()?;

    let mut utf16: Vec<u16> = text.encode_utf16().collect();
    utf16.push(0);
    let byte_len = utf16.len() * std::mem::size_of::<u16>();

    unsafe {
        EmptyClipboard().map_err(|e| format!("Failed to empty clipboard: {e}"))?;

        let hglobal = GlobalAlloc(GMEM_MOVEABLE, byte_len)
            .map_err(|e| format!("Failed to allocate clipboard memory: {e}"))?;

        let dst = GlobalLock(hglobal) as *mut u16;
        if dst.is_null() {
            return Err("Failed to lock clipboard memory".to_string());
        }

        copy_nonoverlapping(utf16.as_ptr(), dst, utf16.len());
        let _ = GlobalUnlock(hglobal);

        let handle = HANDLE(hglobal.0 as *mut c_void);
        SetClipboardData(CF_UNICODETEXT_FORMAT, handle)
            .map_err(|e| format!("Failed to set clipboard data: {e}"))?;
    }

    Ok(())
}

fn decode_base64_bytes(input: &str, url_safe: bool) -> Option<Vec<u8>> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    let stripped = trimmed.trim_end_matches('=');
    let pad_len = trimmed.len() - stripped.len();
    if pad_len > 2 {
        return None;
    }
    if !url_safe && trimmed.len() % 4 != 0 {
        return None;
    }
    if stripped.len() % 4 == 1 {
        return None;
    }

    let mut out = Vec::with_capacity((stripped.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;

    for b in stripped.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' if !url_safe => 62,
            b'/' if !url_safe => 63,
            b'-' if url_safe => 62,
            b'_' if url_safe => 63,
            _ => return None,
        };

        buf = (buf << 6) | u32::from(val);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }

    Some(out)
}

fn is_jwt(text: &str) -> bool {
    let parts: Vec<&str> = text.split('.').collect();
    if parts.len() != 3 {
        return false;
    }
    if parts[0].is_empty() || parts[1].is_empty() {
        return false;
    }

    let Some(header_bytes) = decode_base64_bytes(parts[0], true) else {
        return false;
    };
    let Ok(header_str) = std::str::from_utf8(&header_bytes) else {
        return false;
    };
    let Ok(header_json) = serde_json::from_str::<serde_json::Value>(header_str) else {
        return false;
    };

    if let Some(obj) = header_json.as_object() {
        if !(obj.contains_key("alg") || obj.contains_key("typ")) {
            return false;
        }
    } else {
        return false;
    }

    // Also ensure payload decodes as valid UTF-8 JSON
    let Some(payload_bytes) = decode_base64_bytes(parts[1], true) else {
        return false;
    };
    let Ok(payload_str) = std::str::from_utf8(&payload_bytes) else {
        return false;
    };
    serde_json::from_str::<serde_json::Value>(payload_str).is_ok()
}

fn is_json(text: &str) -> bool {
    if text.len() < 2 {
        return false;
    }
    let first = text.as_bytes()[0];
    if first != b'{' && first != b'[' {
        return false;
    }
    serde_json::from_str::<serde_json::Value>(text).is_ok()
}

fn is_base64_text(text: &str) -> bool {
    if text.len() < 8 || text.contains(char::is_whitespace) {
        return false;
    }

    // Avoid false positives on plain lowercase/uppercase English words without padding or mixed signals
    let has_padding = text.ends_with('=');
    let has_special = text.contains('+') || text.contains('/') || text.contains('-') || text.contains('_');
    let has_upper = text.bytes().any(|b| b.is_ascii_uppercase());
    let has_lower = text.bytes().any(|b| b.is_ascii_lowercase());
    let has_digit = text.bytes().any(|b| b.is_ascii_digit());
    let mixed_signals = (has_upper && has_lower && has_digit) || has_padding || has_special;
    if !mixed_signals {
        return false;
    }

    let decoded = decode_base64_bytes(text, false).or_else(|| decode_base64_bytes(text, true));
    let Some(bytes) = decoded else {
        return false;
    };
    if bytes.is_empty() {
        return false;
    }

    let Ok(decoded_str) = std::str::from_utf8(&bytes) else {
        return false;
    };

    decoded_str
        .chars()
        .all(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
}

pub fn classify_payload(raw: &str) -> Option<ClipboardKind> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_CLASSIFY_BYTES {
        return None;
    }

    if is_jwt(trimmed) {
        return Some(ClipboardKind::Jwt);
    }
    if is_json(trimmed) {
        return Some(ClipboardKind::Json);
    }
    if is_base64_text(trimmed) {
        return Some(ClipboardKind::Base64);
    }

    None
}

pub fn build_preview(raw: &str) -> String {
    let collapsed = raw
        .trim()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    let mut chars = collapsed.chars();
    let head: String = chars.by_ref().take(PREVIEW_MAX_CHARS).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn kind_label(kind: Option<ClipboardKind>) -> &'static str {
    match kind {
        Some(ClipboardKind::Json) => "json",
        Some(ClipboardKind::Jwt) => "jwt",
        Some(ClipboardKind::Base64) => "base64",
        None => "text",
    }
}

pub fn spawn_clipboard_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_seq = unsafe { GetClipboardSequenceNumber() };

        // Seed history with whatever text is already on the clipboard at startup
        if let Ok(initial) = get_clipboard_text() {
            if !initial.trim().is_empty() && initial.len() <= MAX_CLASSIFY_BYTES {
                let kind = classify_payload(&initial);
                let _ = app.emit(
                    "island://clipboard-changed",
                    ClipboardChangedPayload {
                        text: initial.clone(),
                        kind: kind_label(kind),
                        preview: build_preview(&initial),
                        timestamp: now_unix_ms(),
                    },
                );
            }
        }

        loop {
            std::thread::sleep(Duration::from_millis(350));
            let current_seq = unsafe { GetClipboardSequenceNumber() };
            if current_seq == last_seq {
                continue;
            }
            last_seq = current_seq;

            let Ok(text) = get_clipboard_text() else {
                continue;
            };

            let trimmed_empty = text.trim().is_empty();
            let detected_kind = classify_payload(&text);

            let is_self_write = if let Ok(mut last_written) = last_written_store().lock() {
                if last_written.as_deref() == Some(text.as_str()) {
                    *last_written = None;
                    true
                } else {
                    false
                }
            } else {
                false
            };

            if !trimmed_empty && text.len() <= MAX_CLASSIFY_BYTES {
                let _ = app.emit(
                    "island://clipboard-changed",
                    ClipboardChangedPayload {
                        text: text.clone(),
                        kind: kind_label(detected_kind),
                        preview: build_preview(&text),
                        timestamp: now_unix_ms(),
                    },
                );
            }

            if is_self_write {
                continue;
            }

            if let Some(kind) = detected_kind {
                let payload = ClipboardDetectedPayload {
                    kind,
                    preview: build_preview(&text),
                };
                let _ = app.emit("island://clipboard-detected", payload);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{build_preview, classify_payload, ClipboardKind};

    #[test]
    fn classifies_valid_json_objects_and_arrays() {
        assert_eq!(
            classify_payload(r#"{"port":3000,"ok":true}"#),
            Some(ClipboardKind::Json)
        );
        assert_eq!(classify_payload("[1, 2, 3]"), Some(ClipboardKind::Json));
        assert_eq!(classify_payload("{invalid json}"), None);
    }

    #[test]
    fn classifies_valid_jwt_before_base64() {
        // {"alg":"HS256","typ":"JWT"}.{"sub":"123","exp":1999999999}.sig
        let jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMiLCJleHAiOjE5OTk5OTk5OTl9.signature";
        assert_eq!(classify_payload(jwt), Some(ClipboardKind::Jwt));
    }

    #[test]
    fn classifies_base64_and_rejects_plain_words() {
        assert_eq!(
            classify_payload("SGVsbG8sIHdvcmxkIQ=="),
            Some(ClipboardKind::Base64)
        );
        assert_eq!(classify_payload("dGVzdA=="), Some(ClipboardKind::Base64));
        assert_eq!(classify_payload("settings"), None);
        assert_eq!(classify_payload("hello world"), None);
    }

    #[test]
    fn truncates_preview_safely() {
        let long = "a".repeat(80);
        let preview = build_preview(&long);
        assert!(preview.ends_with("..."));
        assert_eq!(preview.chars().count(), 59);
    }
}
