# PulseLock — Build the Windows installer (.exe)

The project is already configured:

- `src-tauri/tauri.conf.json` bundles **NSIS** (`PulseLock_0.1.0_x64-setup.exe`)
  and **MSI**, per-machine install, app name / version / publisher / icon set.
- `src-tauri/app.manifest` requests **Administrator** on launch
  (`requireAdministrator`), wired in through `src-tauri/build.rs`.
- Icons live in `src-tauri/icons/` (`icon.ico` + PNG sizes).

## Prerequisites (install once)

1. **Node.js 18+** — https://nodejs.org (LTS)
2. **Rust** — https://rustup.rs, then in a terminal:
   `rustup default stable-msvc`
3. **Visual Studio Build Tools 2022** — https://visualstudio.microsoft.com/visual-cpp-build-tools/
   Tick **"Desktop development with C++"** (MSVC + Windows SDK).
4. **WebView2 Runtime** — preinstalled on Windows 11; on Windows 10 get it
   from Microsoft's WebView2 page. The NSIS installer also bootstraps it.

## Build commands (exact)

Open PowerShell in the unzipped `pulselock` folder:

```powershell
npm install
npm run tauri build
```

That's it. First build takes a few minutes (Rust compiles once).

## Where the files land

```
src-tauri\target\release\bundle\nsis\PulseLock_0.1.0_x64-setup.exe   <- installer (share this)
src-tauri\target\release\bundle\msi\PulseLock_0.1.0_x64_en-US.msi    <- MSI installer
src-tauri\target\release\PulseLock.exe                               <- portable exe
```

- **Installer:** double-click `PulseLock_0.1.0_x64-setup.exe`, accept the
  UAC prompt, finish the wizard. PulseLock appears in the Start menu.
- **Portable:** copy `PulseLock.exe` anywhere and double-click it. It still
  asks for Administrator (needed for `netsh` / PowerShell tweaks) and needs
  WebView2 on the machine, but no installation.

## Troubleshooting

- `link.exe not found` → Visual Studio Build Tools C++ workload missing.
- `cargo not found` → reopen PowerShell after installing Rust.
- SmartScreen warning on first run → normal for unsigned apps:
  **More info → Run anyway**. Code-signing certificate removes it.
- Wi-Fi won't reconnect after a crash → admin terminal:
  `netsh wlan set autoconfig enabled=yes interface="Wi-Fi"`
