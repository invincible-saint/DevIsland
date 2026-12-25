use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::mem::size_of;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::Path;

use serde::Serialize;
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_INSUFFICIENT_BUFFER, HANDLE, NO_ERROR};
use windows::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCP6TABLE_OWNER_PID, MIB_TCPTABLE_OWNER_PID,
    TCP_TABLE_OWNER_PID_LISTENER,
};
use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_FORMAT,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub protocol: &'static str,
    pub context: Option<String>,
}

#[repr(C)]
struct UnicodeString {
    length: u16,
    maximum_length: u16,
    buffer: *mut u16,
}

#[link(name = "ntdll")]
extern "system" {
    fn NtQueryInformationProcess(
        process_handle: *mut c_void,
        process_information_class: u32,
        process_information: *mut c_void,
        process_information_length: u32,
        return_length: *mut u32,
    ) -> i32;
}

const PROCESS_COMMAND_LINE_INFORMATION: u32 = 60;
const STATUS_INFO_LENGTH_MISMATCH: i32 = -1073741820; // 0xC0000004
const STATUS_BUFFER_TOO_SMALL: i32 = -1073741789; // 0xC0000023

const PROTECTED_PROCESSES: &[&str] = &[
    "system",
    "system idle process",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "explorer.exe",
];

struct HandleGuard(HANDLE);

impl Drop for HandleGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

pub fn is_protected_process(pid: u32, process_name: &str) -> bool {
    if pid == 0 || pid == 4 {
        return true;
    }
    let normalized = process_name.trim().to_ascii_lowercase();
    PROTECTED_PROCESSES.contains(&normalized.as_str())
}

pub fn is_localhost_ipv4(addr: Ipv4Addr) -> bool {
    addr.is_loopback() || addr.is_unspecified()
}

pub fn is_localhost_ipv6(addr: Ipv6Addr) -> bool {
    addr.is_loopback() || addr.is_unspecified()
}

fn split_windows_args(cmdline: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;

    for ch in cmdline.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

fn truncate_context(text: String) -> String {
    const MAX_LEN: usize = 36;
    let mut chars = text.chars();
    let head: String = chars.by_ref().take(MAX_LEN).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

fn extract_node_modules_context(arg: &str) -> Option<String> {
    let normalized = arg.replace('\\', "/");
    let marker = "/node_modules/";
    let idx = normalized.find(marker)?;
    let prefix = &normalized[..idx];
    let rest = &normalized[idx + marker.len()..];

    let project = prefix
        .rsplit('/')
        .find(|s| !s.is_empty())
        .map(str::to_string);

    let mut pkg_parts = rest.split('/').filter(|s| !s.is_empty() && *s != ".bin");
    let first = pkg_parts.next()?;
    let pkg = if first.starts_with('@') {
        pkg_parts.next().unwrap_or(first)
    } else {
        first
    };

    let tool = pkg
        .strip_suffix(".js")
        .or_else(|| pkg.strip_suffix(".mjs"))
        .unwrap_or(pkg);

    match project {
        Some(proj) if !proj.eq_ignore_ascii_case(tool) => Some(format!("{proj} • {tool}")),
        _ => Some(tool.to_string()),
    }
}

pub fn extract_process_context(process_name: &str, cmdline: &str) -> Option<String> {
    let args = split_windows_args(cmdline);
    if args.len() <= 1 {
        return None;
    }

    let proc_lower = process_name.to_ascii_lowercase();
    let rest = &args[1..];

    // 1. Check for node_modules path (e.g. vite, next, tsx, webpack)
    for arg in rest {
        if let Some(ctx) = extract_node_modules_context(arg) {
            return Some(truncate_context(ctx));
        }
    }

    // 2. Python `-m <module>` (e.g., `python.exe -m http.server 8000`)
    if proc_lower.starts_with("python") || proc_lower == "py.exe" {
        for window in rest.windows(2) {
            if window[0] == "-m" && !window[1].starts_with('-') {
                return Some(truncate_context(window[1].clone()));
            }
        }
    }

    // 3. Script file or meaningful first positional argument
    for arg in rest {
        if arg.starts_with('-') || arg.starts_with('/') && !arg.contains('.') {
            continue;
        }
        let normalized = arg.replace('\\', "/");
        if let Some(file_name) = normalized.rsplit('/').next().filter(|s| !s.is_empty()) {
            let parent = normalized
                .rsplit('/')
                .nth(1)
                .filter(|s| !s.is_empty() && *s != "." && !s.ends_with(':'));

            let label = match parent {
                Some(dir) if !dir.eq_ignore_ascii_case("bin") => format!("{dir}/{file_name}"),
                _ => file_name.to_string(),
            };
            return Some(truncate_context(label));
        }
    }

    None
}

fn query_process_command_line(pid: u32) -> Option<String> {
    if pid == 0 || pid == 4 {
        return None;
    }

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let _guard = HandleGuard(handle);

        let mut buf_len: u32 = 2048;
        let mut buf = vec![0u8; buf_len as usize];
        let mut ret_len: u32 = 0;

        let mut status = NtQueryInformationProcess(
            handle.0,
            PROCESS_COMMAND_LINE_INFORMATION,
            buf.as_mut_ptr().cast(),
            buf_len,
            &mut ret_len,
        );

        if (status == STATUS_INFO_LENGTH_MISMATCH || status == STATUS_BUFFER_TOO_SMALL)
            && ret_len > buf_len
            && ret_len <= 64 * 1024
        {
            buf_len = ret_len;
            buf.resize(buf_len as usize, 0);
            status = NtQueryInformationProcess(
                handle.0,
                PROCESS_COMMAND_LINE_INFORMATION,
                buf.as_mut_ptr().cast(),
                buf_len,
                &mut ret_len,
            );
        }

        if status < 0 || (buf.len() as usize) < size_of::<UnicodeString>() {
            return None;
        }

        let us = &*(buf.as_ptr() as *const UnicodeString);
        if us.length == 0 || us.buffer.is_null() {
            return None;
        }

        let buf_start = buf.as_ptr() as usize;
        let buf_end = buf_start + buf.len();
        let str_start = us.buffer as usize;
        let str_bytes = usize::from(us.length);
        if str_start < buf_start || str_start + str_bytes > buf_end {
            return None;
        }

        let units = std::slice::from_raw_parts(us.buffer, str_bytes / 2);
        let cmdline = String::from_utf16_lossy(units);
        if cmdline.trim().is_empty() {
            None
        } else {
            Some(cmdline)
        }
    }
}

fn snapshot_process_names() -> HashMap<u32, String> {
    let mut map = HashMap::new();
    map.insert(0, "System Idle Process".to_string());
    map.insert(4, "System".to_string());

    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return map;
        };
        let _guard = HandleGuard(snapshot);

        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if !name.is_empty() {
                    map.insert(entry.th32ProcessID, name);
                }
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
    }

    map
}

fn query_process_name_by_pid(pid: u32) -> Option<String> {
    if pid == 0 {
        return Some("System Idle Process".to_string());
    }
    if pid == 4 {
        return Some("System".to_string());
    }

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let _guard = HandleGuard(handle);

        let mut buf = [0u16; 260];
        let mut len = buf.len() as u32;
        QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .ok()?;

        let full_path = String::from_utf16_lossy(&buf[..len as usize]);
        Path::new(&full_path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
    }
}

fn collect_ipv4_listeners(seen: &mut HashSet<(u16, u32)>) -> Result<(), String> {
    unsafe {
        let mut size: u32 = 0;
        let first = GetExtendedTcpTable(
            None,
            &mut size,
            false,
            AF_INET.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if first != ERROR_INSUFFICIENT_BUFFER.0 && first != NO_ERROR.0 {
            return Err(format!("GetExtendedTcpTable(IPv4) sizing failed: {first}"));
        }
        if size == 0 {
            return Ok(());
        }

        let mut buf = vec![0u8; size as usize];
        let res = GetExtendedTcpTable(
            Some(buf.as_mut_ptr().cast()),
            &mut size,
            false,
            AF_INET.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if res != NO_ERROR.0 {
            return Err(format!("GetExtendedTcpTable(IPv4) failed: {res}"));
        }

        let table = &*(buf.as_ptr() as *const MIB_TCPTABLE_OWNER_PID);
        let rows = std::slice::from_raw_parts(table.table.as_ptr(), table.dwNumEntries as usize);
        for row in rows {
            let ip = Ipv4Addr::from(u32::from_be(row.dwLocalAddr));
            if !is_localhost_ipv4(ip) {
                continue;
            }
            let port = u16::from_be((row.dwLocalPort & 0xFFFF) as u16);
            if port > 0 {
                seen.insert((port, row.dwOwningPid));
            }
        }
    }
    Ok(())
}

fn collect_ipv6_listeners(seen: &mut HashSet<(u16, u32)>) -> Result<(), String> {
    unsafe {
        let mut size: u32 = 0;
        let first = GetExtendedTcpTable(
            None,
            &mut size,
            false,
            AF_INET6.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if first != ERROR_INSUFFICIENT_BUFFER.0 && first != NO_ERROR.0 {
            return Ok(());
        }
        if size == 0 {
            return Ok(());
        }

        let mut buf = vec![0u8; size as usize];
        let res = GetExtendedTcpTable(
            Some(buf.as_mut_ptr().cast()),
            &mut size,
            false,
            AF_INET6.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if res != NO_ERROR.0 {
            return Ok(());
        }

        let table = &*(buf.as_ptr() as *const MIB_TCP6TABLE_OWNER_PID);
        let rows = std::slice::from_raw_parts(table.table.as_ptr(), table.dwNumEntries as usize);
        for row in rows {
            let ip = Ipv6Addr::from(row.ucLocalAddr);
            if !is_localhost_ipv6(ip) {
                continue;
            }
            let port = u16::from_be((row.dwLocalPort & 0xFFFF) as u16);
            if port > 0 {
                seen.insert((port, row.dwOwningPid));
            }
        }
    }
    Ok(())
}

pub fn get_active_ports() -> Result<Vec<PortInfo>, String> {
    let mut seen: HashSet<(u16, u32)> = HashSet::new();
    collect_ipv4_listeners(&mut seen)?;
    let _ = collect_ipv6_listeners(&mut seen);

    let names = snapshot_process_names();
    let mut context_cache: HashMap<u32, Option<String>> = HashMap::new();

    let mut ports: Vec<PortInfo> = seen
        .into_iter()
        .map(|(port, pid)| {
            let process_name = names
                .get(&pid)
                .cloned()
                .or_else(|| query_process_name_by_pid(pid))
                .unwrap_or_else(|| "Unknown".to_string());

            let context = context_cache
                .entry(pid)
                .or_insert_with(|| {
                    query_process_command_line(pid)
                        .and_then(|cmd| extract_process_context(&process_name, &cmd))
                })
                .clone();

            PortInfo {
                port,
                pid,
                process_name,
                protocol: "TCP",
                context,
            }
        })
        .collect();

    ports.sort_by_key(|item| (item.port, item.pid));
    Ok(ports)
}

pub fn kill_process(pid: u32) -> Result<(), String> {
    if pid == std::process::id() {
        return Err("Refusing to terminate DevIsland itself".to_string());
    }

    let names = snapshot_process_names();
    let process_name = names
        .get(&pid)
        .cloned()
        .or_else(|| query_process_name_by_pid(pid))
        .unwrap_or_else(|| "Unknown".to_string());

    if is_protected_process(pid, &process_name) {
        return Err(format!(
            "Refusing to terminate protected Windows process: {process_name} (PID {pid})"
        ));
    }

    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, false, pid)
            .map_err(|e| format!("Failed to open PID {pid} ({process_name}): {e}"))?;
        let _guard = HandleGuard(handle);

        TerminateProcess(handle, 1)
            .map_err(|e| format!("Failed to terminate PID {pid} ({process_name}): {e}"))?;
    }

    Ok(())
}

pub fn open_localhost_url(port: u16) -> Result<(), String> {
    if port == 0 {
        return Err("Invalid port number 0".to_string());
    }

    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let url: Vec<u16> = format!("http://localhost:{port}\0").encode_utf16().collect();

    unsafe {
        let res = ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(url.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        );
        if (res.0 as isize) <= 32 {
            return Err(format!(
                "Failed to open http://localhost:{port} in default browser (code {})",
                res.0 as isize
            ));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        extract_process_context, is_localhost_ipv4, is_localhost_ipv6, is_protected_process,
    };
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn blocks_critical_windows_processes_and_system_pids() {
        assert!(is_protected_process(0, "System Idle Process"));
        assert!(is_protected_process(4, "System"));
        assert!(is_protected_process(812, "svchost.exe"));
        assert!(is_protected_process(812, "SVCHOST.EXE"));
        assert!(is_protected_process(1200, "explorer.exe"));
        assert!(is_protected_process(900, "csrss.exe"));
        assert!(is_protected_process(901, "lsass.exe"));
        assert!(is_protected_process(902, "wininit.exe"));
        assert!(is_protected_process(903, "smss.exe"));
        assert!(is_protected_process(904, "services.exe"));
        assert!(is_protected_process(905, "Registry"));
        assert!(!is_protected_process(14500, "node.exe"));
        assert!(!is_protected_process(14501, "python.exe"));
    }

    #[test]
    fn filters_localhost_and_wildcard_addresses() {
        assert!(is_localhost_ipv4(Ipv4Addr::new(127, 0, 0, 1)));
        assert!(is_localhost_ipv4(Ipv4Addr::new(0, 0, 0, 0)));
        assert!(!is_localhost_ipv4(Ipv4Addr::new(192, 168, 1, 10)));

        assert!(is_localhost_ipv6(Ipv6Addr::LOCALHOST));
        assert!(is_localhost_ipv6(Ipv6Addr::UNSPECIFIED));
    }

    #[test]
    fn extracts_runtime_and_project_context_from_command_lines() {
        let vite_cmd = r#""C:\Program Files\nodejs\node.exe" "C:\Users\dev\DevIsland\node_modules\vite\bin\vite.js" --port 1420"#;
        assert_eq!(
            extract_process_context("node.exe", vite_cmd).as_deref(),
            Some("DevIsland • vite")
        );

        let py_cmd = r#"python.exe -m http.server 8000"#;
        assert_eq!(
            extract_process_context("python.exe", py_cmd).as_deref(),
            Some("http.server")
        );

        let script_cmd = r#"node.exe C:\projects\api\server.js"#;
        assert_eq!(
            extract_process_context("node.exe", script_cmd).as_deref(),
            Some("api/server.js")
        );
    }
}
