# PulseLock — Gaming Network & Wi-Fi Ping Spike Booster

Modern, lightweight Windows 10/11 desktop app (Tauri 2 + React + TypeScript +
Tailwind) that eliminates Wi-Fi ping spikes and stabilizes jitter for
competitive games — without touching game files, injecting DLLs, or
triggering Vanguard / VAC / Easy Anti-Cheat.

## What it does

- **Background Scan Blocker** — `netsh wlan set autoconfig enabled=no`
  while you play (stops the ~60s Windows network scan that spikes ping),
  automatically re-enabled when the game closes or boost turns off.
- **Adapter Power Saving Killer** — Maximum Performance, Windows can no
  longer turn the Wi-Fi adapter off to save power.
- **Roaming Aggressiveness = Lowest** and **5 GHz preferred** toggles
  (skipped silently if your driver doesn't expose them).
- **Live telemetry** — 60-second rolling ping / jitter / packet-loss chart
  against EU regions or a custom IP.
- **Smart DNS benchmarker** — Cloudflare vs Google vs Quad9, one-click apply.
- **Gaming tweaks** — NetworkThrottlingIndex disabled, RSS on, LSO off.
- **Game auto-detect** — Valorant, CS2, Roblox, FC 27, Aion 2: Match Mode
  on launch, full auto-revert on exit.
- **100% reversible** — a JSON snapshot (autoconfig, DNS, registry, power
  plan) is saved to `%LOCALAPPDATA%\PulseLock\snapshot.json` before the
  first change. Settings → Restore Defaults puts everything back.
- **4 themes** — Obsidian Pro, Stealth Monochrome, Cyber Midnight,
  Clean Daylight (CSS variables + frosted glass).

## Safety model

- Every system command runs through one wrapper with error capture.
- No process is ever killed silently; bandwidth hogs are only reported.
- Without Administrator rights the app runs in **Monitor Only** mode:
  telemetry and diagnostics work, tweaks are disabled.

## Build & run (Windows)

Prerequisites: Node 18+, Rust (stable, MSVC), WebView2 (preinstalled on
Windows 11), Visual Studio Build Tools with the C++ workload.

```powershell
npm install
npm run tauri dev      # development, hot reload
npm run tauri build    # release installer (.msi + .exe) in src-tauri/target/release/bundle
```

Right-click the built `PulseLock.exe` → **Run as administrator** for full
tweak access. To always elevate, set `requestedExecutionLevel` to
`requireAdministrator` in `src-tauri/app.manifest` and reference it from
`tauri.conf.json` (`bundle.windows` / build script) — left optional so
Monitor Only mode stays available.

## Project structure

```
pulselock/
├─ src/
│  ├─ App.tsx          # 5 views: Dashboard, Wi-Fi, Games, Diagnostics, Settings
│  ├─ index.css        # 4-theme CSS-variable engine
│  └─ lib/api.ts       # typed Tauri command wrapper (+ browser preview fallback)
├─ src-tauri/
│  ├─ src/main.rs      # netsh/PowerShell/registry backend, snapshot, ping engine
│  ├─ Cargo.toml
│  └─ tauri.conf.json  # frameless window, NSIS/MSI bundle
├─ index.html
└─ package.json
```

## Notes

- Idle footprint target: <40 MB RAM (Tauri + WebView2, no Electron).
- If Wi-Fi stops reconnecting after a crash, run once in an admin terminal:
  `netsh wlan set autoconfig enabled=yes interface="Wi-Fi"`.
- Nagle's Algorithm registry values are per-interface GUID; PulseLock ships
  the safe global tweaks (throttling index, RSS, LSO) and leaves per-adapter
  Nagle edits to a future opt-in, since a wrong GUID write is the one tweak
  that isn't cleanly reversible.
