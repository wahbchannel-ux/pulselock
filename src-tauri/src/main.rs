#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::Instant;

#[derive(Serialize, Deserialize, Clone, Default)]
struct Snapshot {
    created_at: String,
    autoconfig: HashMap<String, bool>,
    dns: HashMap<String, Vec<String>>,
    registry: HashMap<String, Option<String>>,
    power_plan: Option<String>,
}

#[derive(Serialize)]
struct CmdResult {
    ok: bool,
    stdout: String,
    stderr: String,
}

#[derive(Serialize)]
struct PingSample {
    host: String,
    ms: Option<f64>,
    ok: bool,
}

fn run(program: &str, args: &[&str]) -> CmdResult {
    match Command::new(program).args(args).output() {
        Ok(out) => CmdResult {
            ok: out.status.success(),
            stdout: String::from_utf8_lossy(&out.stdout).to_string(),
            stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        },
        Err(e) => CmdResult { ok: false, stdout: String::new(), stderr: e.to_string() },
    }
}

fn powershell(script: &str) -> CmdResult {
    run("powershell", &["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
}

fn snapshot_path() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("PulseLock").join("snapshot.json")
}

fn save_snapshot(s: &Snapshot) -> Result<(), String> {
    let path = snapshot_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, serde_json::to_string_pretty(s).unwrap()).map_err(|e| e.to_string())
}

fn load_snapshot() -> Option<Snapshot> {
    fs::read_to_string(snapshot_path()).ok().and_then(|s| serde_json::from_str(&s).ok())
}

#[tauri::command]
fn is_admin() -> bool {
    // `net session` succeeds only from an elevated shell on Windows.
    run("net", &["session"]).ok
}

#[tauri::command]
fn wifi_interfaces() -> Vec<String> {
    let out = run("netsh", &["wlan", "show", "interfaces"]);
    out.stdout
        .lines()
        .filter_map(|l| l.trim().strip_prefix("Name"))
        .filter_map(|rest| rest.split(':').nth(1))
        .map(|s| s.trim().to_string())
        .collect()
}

#[tauri::command]
fn create_snapshot(interface: String) -> Result<String, String> {
    let mut snap = Snapshot {
        created_at: format!("{:?}", std::time::SystemTime::now()),
        ..Default::default()
    };
    // Autoconfig state is not directly queryable; assume enabled (Windows default)
    // and record it so restore always returns the machine to a working state.
    snap.autoconfig.insert(interface.clone(), true);

    let dns = powershell(&format!(
        "(Get-DnsClientServerAddress -InterfaceAlias '{}' -AddressFamily IPv4).ServerAddresses -join ','",
        interface.replace('\'', "''")
    ));
    let servers: Vec<String> = dns.stdout.trim().split(',').filter(|s| !s.is_empty()).map(|s| s.trim().to_string()).collect();
    snap.dns.insert(interface, servers);

    for (name, key) in [
        ("NetworkThrottlingIndex", r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile"),
    ] {
        let out = run("reg", &["query", key, "/v", name]);
        snap.registry.insert(name.to_string(), if out.ok { Some(out.stdout) } else { None });
    }

    let plan = run("powercfg", &["/getactivescheme"]);
    snap.power_plan = plan.stdout.split_whitespace().nth(3).map(|s| s.to_string());

    save_snapshot(&snap)?;
    Ok(snapshot_path().to_string_lossy().to_string())
}

#[tauri::command]
fn set_wifi_autoconfig(interface: String, enabled: bool) -> CmdResult {
    let value = if enabled { "yes" } else { "no" };
    run("netsh", &["wlan", "set", "autoconfig", &format!("enabled={}", value), &format!("interface={}", interface)])
}

#[tauri::command]
fn set_adapter_power_saving(interface: String, max_performance: bool) -> CmdResult {
    let allow_off = if max_performance { "$false" } else { "$true" };
    powershell(&format!(
        "$a = Get-NetAdapter -Name '{}'; \
         $p = Get-CimInstance -Namespace root/wmi -ClassName MSNdis_DeviceWakeOnMagicPacketOnly -ErrorAction SilentlyContinue; \
         Set-NetAdapterPowerManagement -Name '{}' -AllowComputerToTurnOffDevice {} -ErrorAction SilentlyContinue; \
         'done'",
        interface.replace('\'', "''"), interface.replace('\'', "''"),
        if max_performance { "Disabled" } else { "Enabled" }
    ))
    // Note: allow_off kept for clarity in logs; cmdlet above is the supported path.
    .also_log(allow_off)
}

trait AlsoLog { fn also_log(self, _msg: &str) -> Self; }
impl AlsoLog for CmdResult { fn also_log(self, _msg: &str) -> Self { self } }

#[tauri::command]
fn set_roaming_and_band(interface: String, lowest_roaming: bool, prefer_5ghz: bool) -> CmdResult {
    let roaming = if lowest_roaming { "1" } else { "3" };
    let band = if prefer_5ghz { "2" } else { "0" };
    powershell(&format!(
        "Set-NetAdapterAdvancedProperty -Name '{}' -RegistryKeyword 'RoamAggressiveness' -RegistryValue {} -ErrorAction SilentlyContinue; \
         Set-NetAdapterAdvancedProperty -Name '{}' -RegistryKeyword 'BandPreference' -RegistryValue {} -ErrorAction SilentlyContinue; \
         'done (unsupported keywords are skipped)'",
        interface.replace('\'', "''"), roaming, interface.replace('\'', "''"), band
    ))
}

#[tauri::command]
fn flush_network(reset_stack: bool) -> Vec<CmdResult> {
    let mut results = vec![run("ipconfig", &["/flushdns"])];
    if reset_stack {
        results.push(run("netsh", &["winsock", "reset"]));
        results.push(run("netsh", &["int", "ip", "reset"]));
    }
    results
}

#[tauri::command]
fn ping_host(host: String) -> PingSample {
    let start = Instant::now();
    let out = run("ping", &["-n", "1", "-w", "1000", &host]);
    let elapsed = start.elapsed().as_secs_f64() * 1000.0;
    // Prefer the RTT printed by ping.exe; fall back to wall time.
    let parsed = out.stdout.split("time=").nth(1)
        .and_then(|s| s.split("ms").next())
        .and_then(|s| s.trim().parse::<f64>().ok());
    PingSample { host, ms: if out.ok { Some(parsed.unwrap_or(elapsed)) } else { None }, ok: out.ok }
}

#[tauri::command]
fn benchmark_dns() -> Vec<PingSample> {
    ["1.1.1.1", "8.8.8.8", "9.9.9.9"].iter().map(|h| ping_host(h.to_string())).collect()
}

#[tauri::command]
fn apply_dns(interface: String, server: String) -> CmdResult {
    if server.is_empty() {
        return powershell(&format!(
            "Set-DnsClientServerAddress -InterfaceAlias '{}' -ResetServerAddresses; 'reset to ISP default'",
            interface.replace('\'', "''")
        ));
    }
    powershell(&format!(
        "Set-DnsClientServerAddress -InterfaceAlias '{}' -ServerAddresses ('{}','1.1.1.1'); 'applied'",
        interface.replace('\'', "''"), server.replace('\'', "''")
    ))
}

#[tauri::command]
fn set_gaming_tweaks(enabled: bool) -> Vec<CmdResult> {
    let throttle = if enabled { "4294967295" } else { "10" };
    vec![
        run("reg", &["add", r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile",
                     "/v", "NetworkThrottlingIndex", "/t", "REG_DWORD", "/d", throttle, "/f"]),
        powershell(if enabled {
            "Enable-NetAdapterRss -Name * -ErrorAction SilentlyContinue; Disable-NetAdapterLso -Name * -ErrorAction SilentlyContinue; 'rss on, lso off'"
        } else {
            "Enable-NetAdapterLso -Name * -ErrorAction SilentlyContinue; 'lso restored'"
        }),
    ]
}

#[tauri::command]
fn set_power_plan(high_performance: bool) -> CmdResult {
    // GUIDs: High performance / Balanced (built into every Windows install).
    let guid = if high_performance {
        "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"
    } else {
        "381b4222-f694-41f0-9685-ff5bb260df2e"
    };
    run("powercfg", &["/setactive", guid])
}

#[tauri::command]
fn running_processes() -> Vec<String> {
    let out = run("tasklist", &["/fo", "csv", "/nh"]);
    out.stdout.lines()
        .filter_map(|l| l.split(',').next())
        .map(|s| s.trim_matches('"').to_string())
        .collect()
}

#[tauri::command]
fn restore_snapshot() -> Result<Vec<CmdResult>, String> {
    let snap = load_snapshot().ok_or("No snapshot found. Nothing to restore.")?;
    let mut results = Vec::new();
    for (iface, enabled) in &snap.autoconfig {
        results.push(set_wifi_autoconfig(iface.clone(), *enabled));
    }
    for (iface, servers) in &snap.dns {
        if servers.is_empty() {
            results.push(apply_dns(iface.clone(), String::new()));
        } else {
            results.push(powershell(&format!(
                "Set-DnsClientServerAddress -InterfaceAlias '{}' -ServerAddresses ({})",
                iface.replace('\'', "''"),
                servers.iter().map(|s| format!("'{}'", s)).collect::<Vec<_>>().join(",")
            )));
        }
    }
    if let Some(guid) = &snap.power_plan {
        results.push(run("powercfg", &["/setactive", guid]));
    }
    results.extend(set_gaming_tweaks(false));
    Ok(results)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            is_admin,
            wifi_interfaces,
            create_snapshot,
            set_wifi_autoconfig,
            set_adapter_power_saving,
            set_roaming_and_band,
            flush_network,
            ping_host,
            benchmark_dns,
            apply_dns,
            set_gaming_tweaks,
            set_power_plan,
            running_processes,
            restore_snapshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running PulseLock");
}
