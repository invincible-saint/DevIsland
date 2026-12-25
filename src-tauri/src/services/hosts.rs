use std::fs;
use std::net::IpAddr;
use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

const HOSTS_PATH: &str = r"C:\Windows\System32\drivers\etc\hosts";
const HOSTS_BACKUP_PATH: &str = r"C:\Windows\System32\drivers\etc\hosts.bak";
const DEV_ISLAND_TAG: &str = "# dev-island";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostsEntry {
    pub id: String,
    pub ip: String,
    pub hostname: String,
    pub enabled: bool,
}

fn is_tagged_line(line: &str) -> bool {
    line.trim_end().ends_with(DEV_ISLAND_TAG)
}

pub fn validate_hosts_entry(entry: &HostsEntry) -> Result<(), String> {
    let ip = entry.ip.trim();
    ip.parse::<IpAddr>()
        .map_err(|_| format!("Invalid IP address: '{ip}'"))?;

    let host = entry.hostname.trim();
    if host.is_empty() || host.len() > 253 {
        return Err(format!("Invalid hostname length: '{host}'"));
    }
    if host.starts_with('.') || host.ends_with('.') || host.starts_with('-') || host.ends_with('-')
    {
        return Err(format!("Invalid hostname format: '{host}'"));
    }
    if !host
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err(format!("Invalid characters in hostname: '{host}'"));
    }

    Ok(())
}

pub fn parse_hosts_entries(content: &str) -> Vec<HostsEntry> {
    let mut entries = Vec::new();

    for (idx, raw_line) in content.lines().enumerate() {
        if !is_tagged_line(raw_line) {
            continue;
        }

        let trimmed = raw_line.trim();
        let (enabled, without_comment) = if let Some(rest) = trimmed.strip_prefix('#') {
            (false, rest.trim())
        } else {
            (true, trimmed)
        };

        let body = without_comment
            .strip_suffix(DEV_ISLAND_TAG)
            .unwrap_or(without_comment)
            .trim();

        let mut parts = body.split_whitespace();
        let (Some(ip), Some(hostname)) = (parts.next(), parts.next()) else {
            continue;
        };

        let candidate = HostsEntry {
            id: format!("host-{idx}"),
            ip: ip.to_string(),
            hostname: hostname.to_string(),
            enabled,
        };

        if validate_hosts_entry(&candidate).is_ok() {
            entries.push(candidate);
        }
    }

    entries
}

pub fn merge_hosts_content(existing: &str, entries: &[HostsEntry]) -> Result<String, String> {
    for entry in entries {
        validate_hosts_entry(entry)?;
    }

    let mut preserved: Vec<String> = existing
        .lines()
        .filter(|line| !is_tagged_line(line))
        .map(str::to_string)
        .collect();

    while preserved.last().is_some_and(|line| line.trim().is_empty()) {
        preserved.pop();
    }

    for entry in entries {
        let ip = entry.ip.trim();
        let host = entry.hostname.trim();
        let formatted = if entry.enabled {
            format!("{ip} {host} {DEV_ISLAND_TAG}")
        } else {
            format!("# {ip} {host} {DEV_ISLAND_TAG}")
        };
        preserved.push(formatted);
    }

    let mut output = preserved.join("\r\n");
    if !output.is_empty() {
        output.push_str("\r\n");
    }
    Ok(output)
}

pub fn get_hosts_entries() -> Result<Vec<HostsEntry>, String> {
    let path = Path::new(HOSTS_PATH);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let content =
        fs::read_to_string(path).map_err(|e| format!("Failed to read hosts file: {e}"))?;
    Ok(parse_hosts_entries(&content))
}

pub fn save_hosts_entries(entries: Vec<HostsEntry>) -> Result<(), String> {
    let existing = if Path::new(HOSTS_PATH).exists() {
        fs::read_to_string(HOSTS_PATH).map_err(|e| format!("Failed to read hosts file: {e}"))?
    } else {
        String::new()
    };

    let merged = merge_hosts_content(&existing, &entries)?;

    let temp_dir = std::env::temp_dir();
    let temp_hosts = temp_dir.join("devisland-hosts.tmp");
    let temp_ps1 = temp_dir.join("devisland-apply-hosts.ps1");

    fs::write(&temp_hosts, merged.as_bytes())
        .map_err(|e| format!("Failed to write temporary hosts file: {e}"))?;

    let temp_hosts_escaped = temp_hosts.to_string_lossy().replace('\'', "''");
    let ps1_body = format!(
        "$ErrorActionPreference = 'Stop'\r\n\
         if (Test-Path -LiteralPath '{HOSTS_PATH}') {{\r\n\
           Copy-Item -LiteralPath '{HOSTS_PATH}' -Destination '{HOSTS_BACKUP_PATH}' -Force\r\n\
         }}\r\n\
         Copy-Item -LiteralPath '{temp_hosts_escaped}' -Destination '{HOSTS_PATH}' -Force\r\n"
    );

    if let Err(err) = fs::write(&temp_ps1, ps1_body.as_bytes()) {
        let _ = fs::remove_file(&temp_hosts);
        return Err(format!("Failed to write elevation helper script: {err}"));
    }

    let ps1_escaped = temp_ps1.to_string_lossy().replace('\'', "''");
    let elevate_cmd = format!(
        "$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{ps1_escaped}'; exit $p.ExitCode"
    );

    let status = Command::new("powershell.exe")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &elevate_cmd])
        .status();

    let _ = fs::remove_file(&temp_hosts);
    let _ = fs::remove_file(&temp_ps1);

    match status {
        Ok(exit) if exit.success() => Ok(()),
        Ok(exit) => Err(format!(
            "Elevated hosts update failed or was cancelled (code {:?})",
            exit.code()
        )),
        Err(err) => Err(format!("Failed to launch UAC PowerShell prompt: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::{merge_hosts_content, parse_hosts_entries, HostsEntry};

    #[test]
    fn parses_only_dev_island_tagged_lines() {
        let sample = "\
127.0.0.1 localhost\r\n\
# system comment\r\n\
127.0.0.1 api.local # dev-island\r\n\
# 127.0.0.1 admin.local # dev-island\r\n";

        let parsed = parse_hosts_entries(sample);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].ip, "127.0.0.1");
        assert_eq!(parsed[0].hostname, "api.local");
        assert!(parsed[0].enabled);
        assert_eq!(parsed[1].hostname, "admin.local");
        assert!(!parsed[1].enabled);
    }

    #[test]
    fn preserves_system_entries_and_rejects_invalid_hosts() {
        let existing = "127.0.0.1 localhost\r\n10.0.0.5 corp.internal\r\n127.0.0.1 old.local # dev-island\r\n";
        let next = vec![HostsEntry {
            id: "1".to_string(),
            ip: "127.0.0.1".to_string(),
            hostname: "app.local".to_string(),
            enabled: true,
        }];

        let merged = merge_hosts_content(existing, &next).expect("merge valid hosts");
        assert!(merged.contains("127.0.0.1 localhost"));
        assert!(merged.contains("10.0.0.5 corp.internal"));
        assert!(!merged.contains("old.local"));
        assert!(merged.contains("127.0.0.1 app.local # dev-island"));

        let bad = vec![HostsEntry {
            id: "2".to_string(),
            ip: "not-an-ip".to_string(),
            hostname: "app.local".to_string(),
            enabled: true,
        }];
        assert!(merge_hosts_content(existing, &bad).is_err());
    }
}
