# DevIsland for Windows

![Windows 10/11](https://img.shields.io/badge/OS-Windows%2010%2F11-0078D4?style=flat-square&logo=windows&logoColor=white)
![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-DEA584?style=flat-square&logo=rust&logoColor=black)
![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-3-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)

A lightweight, native-feeling **Dynamic Island** utility dock anchored to the top-center of your Windows desktop. DevIsland stays out of the way as a compact pill until you hover over it, press `Alt + Space`, or copy a developer payload—giving you instant micro-tools without switching windows or terminals.

Built with **Tauri v2** (Rust + WebView2), Win32 APIs, and **React 18 + TypeScript**.

---

## Features

### Floating Win32 Dynamic Island Shell
- **Smooth morphing pill** across four states (`dormant`, `alert`, `dock`, `expanded`) using `cubic-bezier(0.22, 1, 0.36, 1)` transitions.
- **Frameless, transparent, always-on-top** (`HWND_TOPMOST`) and **DPI-aware** top-center anchoring on the primary monitor.
- **Hidden from Taskbar & `Alt + Tab`** via `WS_EX_TOOLWINDOW`.
- **Smart hover & dynamic click-through** combining `WS_EX_TRANSPARENT` with Win32 cursor hit-testing (`GetCursorPos`), so transparent margins pass clicks through to underlying windows while hovering the pill opens the dock and keeps every control clickable.
- **Fullscreen suppression** automatically hides the island when fullscreen games or videos are active.
- **Global shortcut** (`Alt + Space`) to toggle the expanded workspace; `Esc` or clicking outside collapses it and restores focus to your previous window.
- **System tray icon** with *Toggle Island*, *Settings*, *Launch at Startup*, and *Quit DevIsland*.

### Smart Clipboard Formatter & History
- **Persistent Clipboard History** (up to 50 items stored locally) capturing copied text, JSON, JWTs, and Base64 strings automatically in the background.
  - Search by content, filter by type (`All`, `Text`, `JSON`, `JWT`, `B64`), pin/unpin entries, delete individual items, clear unpinned entries, re-copy in one click, or open any item directly in the formatter.
- **Ambient Alert chip**: copying JSON, JWT, or Base64 briefly expands a 4-second notification chip (auto-pauses on hover) with a 1-click action.
- **Formatters & Decoders**:
  - **JSON:** Pretty-print, minify, live syntax validation, and copy.
  - **JWT:** Base64URL header & payload decoding with `exp` expiration status badge.
  - **Base64:** UTF-8 encode and decode with invalid-input handling.

### Localhost Port Killer
- Scans active listening IPv4 and IPv6 TCP ports on localhost/wildcard interfaces (`127.0.0.1`, `0.0.0.0`, `::1`, `::`) via `GetExtendedTcpTable`.
- Displays **Port**, **Process Name**, **PID**, and **Protocol** with live filtering and manual rescan.
- **Safe 1-click termination**: blocks critical Windows system processes (`System`, `System Idle Process`, `Registry`, `smss.exe`, `csrss.exe`, `wininit.exe`, `services.exe`, `lsass.exe`, `svchost.exe`, `explorer.exe`) as well as PID `0`, PID `4`, and DevIsland itself.

### Scratchpad & Live Regex Tester
- **Scratchpad:** Auto-saved local notes with character/line counts, 1-click copy, and clear.
- **Regex Tester:** Pattern input, toggleable `g`, `i`, and `m` flags, clipboard quick-fill, invalid-pattern error reporting, match count badge, and live inline match highlighting.

### Screen Color Picker
- Samples the pixel directly under your cursor anywhere on screen via Win32 `GetCursorPos` / `GetDC` / `GetPixel`.
- Offers **Sample Cursor** (instant) and **Pick in 2s** (delayed countdown so you can position your mouse).
- 1-click copy for **`HEX`**, **`RGB`**, and **`HSL`**, plus a persistent recent color swatch history.

---

## Island States

| State | Size (W × H) | Trigger | Behavior |
| :--- | :---: | :--- | :--- |
| **Dormant** | `160 × 32 px` | Default / idle | Minimal dark pill showing status dot and active port count. Click-through outside pill bounds. |
| **Ambient Alert** | `260 × 40 px` | Copy JSON / JWT / Base64 | Auto-collapses after 4s (pauses on hover); 1-click action jumps to the formatter. |
| **Quick Dock** | `360 × 52 px` | Hover over Dormant pill | Reveals quick-launch buttons for Clipboard, Ports, Notes/Regex, Picker, and Settings. |
| **Expanded Workspace** | `480 × 320 px` | Click tool icon or `Alt + Space` | Opens the active tool UI. Collapses on `Esc` or clicking outside. |

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + Space` | Toggle the Expanded Workspace |
| `Esc` | Collapse the island and return focus to the previous window |

---

## Tech Stack

- **Desktop Framework:** [Tauri v2](https://v2.tauri.app/) (Rust backend + WebView2 frontend)
- **Backend:** Rust, `windows` crate (`0.58`), `tokio`, `serde` / `serde_json`
- **Tauri Plugins:** `tauri-plugin-global-shortcut`, `tauri-plugin-autostart`
- **Frontend:** React 18, TypeScript (`strict`), Vite 6, Tailwind CSS 3, Lucide React

---

## Prerequisites

- **OS:** Windows 10 (21H2+) or Windows 11
- **Node.js & npm:** LTS or newer
- **Rust toolchain:** stable MSVC toolchain (`x86_64-pc-windows-msvc`) via [rustup.rs](https://rustup.rs/) or:
  ```powershell
  winget install Rustlang.Rustup
  ```
- **C++ Build Tools:** Visual Studio / Build Tools with the **Desktop development with C++** workload and Windows 10/11 SDK
- **WebView2 Runtime:** pre-installed on Windows 11 and modern Windows 10

---

## Getting Started

```powershell
# 1. Clone the repository
git clone <repo-url>
cd DevIsland

# 2. Install frontend dependencies
npm install

# 3. Run in development mode
npm run tauri dev
```

> **Tip:** If Cargo reports `linker 'link.exe' not found`, run your commands from **x64 Native Tools Command Prompt for VS** or initialize your Visual Studio Build Tools `vcvars64.bat` environment first.

### Build Windows Executable & Installers

```powershell
npm run tauri build
```

Generated artifacts:
- **Executable:** `src-tauri/target/release/dev-island.exe`
- **Installers:**
  - `src-tauri/target/release/bundle/msi/` (`.msi`)
  - `src-tauri/target/release/bundle/nsis/` (`-setup.exe`)

---

## Verification & Tests

```powershell
# Frontend typecheck and production build
npm run build

# Rust backend check
cargo check --manifest-path src-tauri/Cargo.toml

# Rust unit tests (window geometry, hit-testing, fullscreen, clipboard classifier, port safety, color conversion)
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## Project Structure

```text
DevIsland/
├── docs/
│   ├── PRD.md                   # Product Requirements Document
│   ├── ARCHITECTURE.md          # System Architecture & IPC Contract
│   └── GEMINI.md                # Workspace rules & constraints
├── src/
│   ├── main.tsx
│   ├── App.tsx                  # Root event listeners, settings & tool router
│   ├── lib/
│   │   └── tauri.ts             # Typed Tauri invoke() and event wrappers
│   ├── store/
│   │   └── useIslandStore.ts    # Island mode, alerts & persistent clipboard history
│   ├── components/
│   │   ├── IslandShell.tsx      # Morphing pill container & hover/click-through handling
│   │   └── AlertChip.tsx        # 4s auto-collapsing Ambient Alert chip
│   └── modules/
│       ├── ClipboardTool.tsx    # Clipboard history + JSON / JWT / Base64 tools
│       ├── PortKillerTool.tsx   # Active localhost TCP ports & safe kill
│       ├── ScratchpadTool.tsx   # Auto-saved notes & live Regex tester
│       └── ColorPickerTool.tsx  # Cursor eyedropper & HEX/RGB/HSL history
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/
    │   └── default.json
    └── src/
        ├── main.rs              # App setup, tray menu, Alt+Space shortcut & watchers
        ├── commands.rs          # #[tauri::command] IPC handlers
        ├── win32/
        │   ├── mod.rs
        │   ├── window.rs        # WS_EX_TOOLWINDOW, click-through & cursor hit-testing
        │   ├── fullscreen.rs    # Fullscreen window detection
        │   └── color_picker.rs  # Screen pixel sampling & color conversions
        └── services/
            ├── mod.rs
            ├── clipboard.rs     # Clipboard watcher, history events & classifier
            └── ports.rs         # TCP port scanning & protected-process kill guard
```

---

## Privacy & Local Storage

DevIsland runs **100% locally** with no cloud sync, accounts, or telemetry. Clipboard history, scratchpad notes, and color picker history are stored locally in your WebView2 profile's `localStorage` and can be cleared from inside each tool at any time.

---

## Documentation

- [Product Requirements Document](docs/PRD.md)
- [System Architecture & IPC Contract](docs/ARCHITECTURE.md)
- [Workspace Engineering Rules](docs/GEMINI.md)

---

## Roadmap

Planned post-MVP additions from the PRD:
- **Docker / ADB status pills** in the Dormant and Quick Dock states.

---

## Contributing

Issues and pull requests are welcome. Please keep Win32 FFI calls isolated under `src-tauri/src/win32/`, match the IPC contract in `docs/ARCHITECTURE.md`, and run the verification commands above before submitting changes.

## License

No license file is currently included in this repository. Add a `LICENSE` file (e.g., MIT or Apache-2.0) before distributing or accepting external contributions.
