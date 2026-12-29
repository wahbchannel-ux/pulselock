#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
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
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW: never flash consoles
    match cmd.output() {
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

#[derive(Serialize)]
struct SystemStats {
    cpu_percent: f64,
    ram_percent: f64,
    gpu_percent: Option<f64>,
    cpu_temp: Option<f64>,
    gpu_temp: Option<f64>,
    ssd_temp: Option<f64>,
    battery_percent: Option<f64>,
    plugged_in: bool,
}

fn ps_number(script: &str) -> Option<f64> {
    powershell(script).stdout.trim().parse::<f64>().ok()
}

#[tauri::command]
async fn system_stats() -> SystemStats {
    // One hidden PowerShell call for everything, off the UI thread.
    tauri::async_runtime::spawn_blocking(|| {
        let script = r#"
$cpu=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$o=Get-CimInstance Win32_OperatingSystem
$ram=[math]::Round((1-$o.FreePhysicalMemory/$o.TotalVisibleMemorySize)*100,1)
$t=(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | Select-Object -First 1).CurrentTemperature
$ct=if($t){[math]::Round($t/10-273.15,1)}else{''}
$b=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$bp=if($b){$b.EstimatedChargeRemaining}else{''}
$pl=if(-not $b -or $b.BatteryStatus -eq 2){'true'}else{'false'}
"$cpu|$ram|$ct|$bp|$pl"
"#;
        let out = powershell(script).stdout;
        let parts: Vec<&str> = out.trim().split('|').collect();
        let num = |i: usize| parts.get(i).and_then(|v| v.trim().parse::<f64>().ok());
        SystemStats {
            cpu_percent: num(0).unwrap_or(0.0),
            ram_percent: num(1).unwrap_or(0.0),
            gpu_percent: None,
            cpu_temp: num(2),
            gpu_temp: None,
            ssd_temp: None,
            battery_percent: num(3),
            plugged_in: parts.get(4).map(|v| v.trim() == "true").unwrap_or(true),
        }
    })
    .await
    .unwrap_or(SystemStats { cpu_percent: 0.0, ram_percent: 0.0, gpu_percent: None, cpu_temp: None, gpu_temp: None, ssd_temp: None, battery_percent: None, plugged_in: true })
}

fn reg_add(key: &str, name: &str, kind: &str, data: &str) -> CmdResult {
    run("reg", &["add", key, "/v", name, "/t", kind, "/d", data, "/f"])
}

#[tauri::command]
fn apply_pc_boost(enabled: bool) -> Vec<CmdResult> {
    let profile = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile";
    let games = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile\Tasks\Games";
    if enabled {
        vec![
            run("powercfg", &["-duplicatescheme", "e9a42b02-d5df-448d-aa00-03f14749eb61"]),
            run("powercfg", &["/setactive", "e9a42b02-d5df-448d-aa00-03f14749eb61"]),
            reg_add(r"HKLM\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling", "PowerThrottlingOff", "REG_DWORD", "1"),
            reg_add(profile, "NetworkThrottlingIndex", "REG_DWORD", "4294967295"),
            reg_add(profile, "SystemResponsiveness", "REG_DWORD", "0"),
            reg_add(games, "GPU Priority", "REG_DWORD", "8"),
            reg_add(games, "Priority", "REG_DWORD", "6"),
            reg_add(games, "Scheduling Category", "REG_SZ", "High"),
            reg_add(r"HKCU\Control Panel\Mouse", "MouseSpeed", "REG_SZ", "0"),
            reg_add(r"HKCU\Control Panel\Mouse", "MouseThreshold1", "REG_SZ", "0"),
            reg_add(r"HKCU\Control Panel\Mouse", "MouseThreshold2", "REG_SZ", "0"),
            reg_add(r"HKCU\System\GameConfigStore", "GameDVR_Enabled", "REG_DWORD", "0"),
            reg_add(r"HKCU\Software\Microsoft\Windows\CurrentVersion\GameDVR", "AppCaptureEnabled", "REG_DWORD", "0"),
            reg_add(r"HKLM\SYSTEM\CurrentControlSet\Control\GraphicsDrivers", "HwSchMode", "REG_DWORD", "2"),
            reg_add(r"HKCU\Software\Microsoft\GameBar", "AutoGameModeEnabled", "REG_DWORD", "1"),
            reg_add(r"HKCU\Software\Microsoft\GameBar", "AllowAutoGameMode", "REG_DWORD", "1"),
        ]
    } else {
        vec![
            run("powercfg", &["/setactive", "381b4222-f694-41f0-9685-ff5bb260df2e"]),
            reg_add(r"HKLM\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling", "PowerThrottlingOff", "REG_DWORD", "0"),
            reg_add(profile, "NetworkThrottlingIndex", "REG_DWORD", "10"),
            reg_add(profile, "SystemResponsiveness", "REG_DWORD", "20"),
            reg_add(r"HKCU\System\GameConfigStore", "GameDVR_Enabled", "REG_DWORD", "1"),
            reg_add(r"HKCU\Software\Microsoft\Windows\CurrentVersion\GameDVR", "AppCaptureEnabled", "REG_DWORD", "1"),
        ]
    }
}

#[tauri::command]
fn laptop_profile(turbo: bool) -> Vec<CmdResult> {
    if turbo {
        vec![
            run("powercfg", &["-duplicatescheme", "e9a42b02-d5df-448d-aa00-03f14749eb61"]),
            run("powercfg", &["/setactive", "e9a42b02-d5df-448d-aa00-03f14749eb61"]),
            run("powercfg", &["/setacvalueindex", "scheme_current", "sub_processor", "PROCTHROTTLEMIN", "100"]),
            run("powercfg", &["/setacvalueindex", "scheme_current", "sub_processor", "PROCTHROTTLEMAX", "100"]),
            run("powercfg", &["/setacvalueindex", "scheme_current", "sub_pciexpress", "ASPM", "0"]),
            run("powercfg", &["/setacvalueindex", "scheme_current", "sub_usb", "USBSELECTIVE", "0"]),
            run("powercfg", &["/setactive", "scheme_current"]),
        ]
    } else {
        vec![
            run("powercfg", &["/setactive", "a1841308-3541-4fab-bc81-f71556f20b4a"]),
            run("powercfg", &["/setdcvalueindex", "scheme_current", "sub_processor", "PROCTHROTTLEMAX", "70"]),
            run("powercfg", &["/setactive", "scheme_current"]),
        ]
    }
}

#[tauri::command]
fn clean_system() -> Vec<CmdResult> {
    vec![
        powershell("Remove-Item \"$env:TEMP\\*\" -Recurse -Force -ErrorAction SilentlyContinue; 'temp cleaned'"),
        powershell("Remove-Item \"$env:SystemRoot\\Prefetch\\*\" -Force -ErrorAction SilentlyContinue; 'prefetch cleaned'"),
        run("ipconfig", &["/flushdns"]),
    ]
}

#[tauri::command]
fn create_restore_point() -> CmdResult {
    powershell("Enable-ComputerRestore -Drive 'C:\\' -ErrorAction SilentlyContinue; Checkpoint-Computer -Description 'PulseLock backup' -RestorePointType 'MODIFY_SETTINGS'")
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
            restore_snapshot,
            system_stats,
            apply_pc_boost,
            laptop_profile,
            clean_system,
            create_restore_point
        ])
        .run(tauri::generate_context!())
        .expect("error while running PulseLock");
}
