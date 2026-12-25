use std::collections::{HashMap, HashSet};
use std::mem::size_of;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::Path;

use serde::Serialize;
use windows::core::PWSTR;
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

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub protocol: &'static str,
}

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
    let mut ports: Vec<PortInfo> = seen
        .into_iter()
        .map(|(port, pid)| {
            let process_name = names
                .get(&pid)
                .cloned()
                .or_else(|| query_process_name_by_pid(pid))
                .unwrap_or_else(|| "Unknown".to_string());

            PortInfo {
                port,
                pid,
                process_name,
                protocol: "TCP",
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

#[cfg(test)]
mod tests {
    use super::{is_localhost_ipv4, is_localhost_ipv6, is_protected_process};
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
}
