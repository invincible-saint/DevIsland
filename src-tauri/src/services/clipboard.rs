use std::ffi::c_void;
use std::ptr::copy_nonoverlapping;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::core::w;
use windows::Win32::Foundation::{HANDLE, HGLOBAL};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};

const CF_UNICODETEXT_FORMAT: u32 = 13;
const MAX_CLASSIFY_BYTES: usize = 256 * 1024;
const PREVIEW_MAX_CHARS: usize = 56;
const MIN_UNIX_SEC: u64 = 946_684_800; // 2000-01-01T00:00:00Z
const MAX_UNIX_SEC: u64 = 4_102_444_800; // 2100-01-01T00:00:00Z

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
    Timestamp,
    Url,
    Cron,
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

struct PrivacyFormats {
    exclude_monitor: u32,
    can_include_history: u32,
}

fn privacy_formats() -> &'static PrivacyFormats {
    static FORMATS: OnceLock<PrivacyFormats> = OnceLock::new();
    FORMATS.get_or_init(|| unsafe {
        PrivacyFormats {
            exclude_monitor: RegisterClipboardFormatW(w!(
                "ExcludeClipboardContentFromMonitorProcessing"
            )),
            can_include_history: RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory")),
        }
    })
}

fn is_clipboard_excluded_from_monitoring() -> bool {
    let formats = privacy_formats();
    unsafe {
        if formats.exclude_monitor != 0 && IsClipboardFormatAvailable(formats.exclude_monitor).is_ok()
        {
            return true;
        }

        if formats.can_include_history != 0
            && IsClipboardFormatAvailable(formats.can_include_history).is_ok()
        {
            if let Ok(_guard) = ClipboardGuard::open() {
                if let Ok(handle) = GetClipboardData(formats.can_include_history) {
                    let hglobal = HGLOBAL(handle.0);
                    let ptr = GlobalLock(hglobal) as *const u32;
                    if !ptr.is_null() && GlobalSize(hglobal) >= std::mem::size_of::<u32>() {
                        let allowed = *ptr != 0;
                        let _ = GlobalUnlock(hglobal);
                        if !allowed {
                            return true;
                        }
                    } else if !ptr.is_null() {
                        let _ = GlobalUnlock(hglobal);
                    }
                }
            }
        }
    }

    false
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
    if parts.len() != 3 || parts[0].is_empty() || parts[1].is_empty() {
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

fn is_unix_timestamp(text: &str) -> bool {
    if !text.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(num) = text.parse::<u64>() else {
        return false;
    };
    match text.len() {
        10 => (MIN_UNIX_SEC..=MAX_UNIX_SEC).contains(&num),
        13 => (MIN_UNIX_SEC * 1000..=MAX_UNIX_SEC * 1000).contains(&num),
        _ => false,
    }
}

fn is_url_with_query(text: &str) -> bool {
    if text.contains(char::is_whitespace) {
        return false;
    }
    let lower = text.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return false;
    }
    let Some(q_idx) = text.find('?') else {
        return false;
    };
    let query = &text[q_idx + 1..];
    let query_no_hash = query.split('#').next().unwrap_or("");
    !query_no_hash.is_empty() && query_no_hash.contains('=')
}

fn parse_cron_value(token: &str, min: u32, max: u32, names: Option<&[&str]>) -> bool {
    if let Ok(n) = token.parse::<u32>() {
        return n >= min && n <= max;
    }
    if let Some(allowed) = names {
        let upper = token.to_ascii_uppercase();
        return allowed.iter().any(|&name| name == upper);
    }
    false
}

fn is_valid_cron_field(field: &str, min: u32, max: u32, names: Option<&[&str]>) -> bool {
    if field.is_empty() {
        return false;
    }

    for part in field.split(',') {
        if part.is_empty() {
            return false;
        }
        let mut slash_parts = part.split('/');
        let base = slash_parts.next().unwrap_or("");
        let step = slash_parts.next();
        if slash_parts.next().is_some() {
            return false;
        }

        if let Some(s) = step {
            let Ok(step_num) = s.parse::<u32>() else {
                return false;
            };
            if step_num == 0 || step_num > max {
                return false;
            }
        }

        if base == "*" {
            continue;
        }
        if let Some((start, end)) = base.split_once('-') {
            if !parse_cron_value(start, min, max, names) || !parse_cron_value(end, min, max, names)
            {
                return false;
            }
        } else if !parse_cron_value(base, min, max, names) {
            return false;
        }
    }

    true
}

fn is_cron_expression(text: &str) -> bool {
    if text.contains('\n') || text.contains('\r') {
        return false;
    }
    let fields: Vec<&str> = text.split_whitespace().collect();
    if fields.len() != 5 {
        return false;
    }

    const MONTHS: &[&str] = &[
        "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
    ];
    const DOWS: &[&str] = &["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

    is_valid_cron_field(fields[0], 0, 59, None)
        && is_valid_cron_field(fields[1], 0, 23, None)
        && is_valid_cron_field(fields[2], 1, 31, None)
        && is_valid_cron_field(fields[3], 1, 12, Some(MONTHS))
        && is_valid_cron_field(fields[4], 0, 7, Some(DOWS))
}

fn is_base64_text(text: &str) -> bool {
    if text.len() < 8 || text.contains(char::is_whitespace) {
        return false;
    }

    let has_padding = text.ends_with('=');
    let has_special =
        text.contains('+') || text.contains('/') || text.contains('-') || text.contains('_');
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
    if is_url_with_query(trimmed) {
        return Some(ClipboardKind::Url);
    }
    if is_unix_timestamp(trimmed) {
        return Some(ClipboardKind::Timestamp);
    }
    if is_cron_expression(trimmed) {
        return Some(ClipboardKind::Cron);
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
        Some(ClipboardKind::Timestamp) => "timestamp",
        Some(ClipboardKind::Url) => "url",
        Some(ClipboardKind::Cron) => "cron",
        None => "text",
    }
}

pub fn spawn_clipboard_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_seq = unsafe { GetClipboardSequenceNumber() };

        if !is_clipboard_excluded_from_monitoring() {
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
        }

        loop {
            std::thread::sleep(Duration::from_millis(350));
            let current_seq = unsafe { GetClipboardSequenceNumber() };
            if current_seq == last_seq {
                continue;
            }
            last_seq = current_seq;

            // Ignore password manager / excluded clipboard entries
            if is_clipboard_excluded_from_monitoring() {
                continue;
            }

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
    fn classifies_unix_timestamps_and_ignores_short_numbers() {
        assert_eq!(
            classify_payload("1700000000"),
            Some(ClipboardKind::Timestamp)
        );
        assert_eq!(
            classify_payload("1700000000000"),
            Some(ClipboardKind::Timestamp)
        );
        assert_eq!(classify_payload("3000"), None);
        assert_eq!(classify_payload("123456789"), None);
    }

    #[test]
    fn classifies_urls_with_query_strings_only() {
        assert_eq!(
            classify_payload("https://api.example.com/v1/users?role=admin&page=2"),
            Some(ClipboardKind::Url)
        );
        assert_eq!(classify_payload("https://example.com/docs"), None);
    }

    #[test]
    fn classifies_cron_expressions_and_rejects_plain_sentences() {
        assert_eq!(classify_payload("*/5 * * * *"), Some(ClipboardKind::Cron));
        assert_eq!(
            classify_payload("0 9 * * MON-FRI"),
            Some(ClipboardKind::Cron)
        );
        assert_eq!(classify_payload("this is five plain words"), None);
        assert_eq!(classify_payload("99 * * * *"), None);
    }

    #[test]
    fn truncates_preview_safely() {
        let long = "a".repeat(80);
        let preview = build_preview(&long);
        assert!(preview.ends_with("..."));
        assert_eq!(preview.chars().count(), 59);
    }
}
