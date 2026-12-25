# Product Requirements Document: DevIsland for Windows

## 1. Product Vision & Goals
**DevIsland** is a native-feeling, floating developer utility dock anchored to the top-center of the Windows desktop. Inspired by the Dynamic Island paradigm, it stays out of the way as a compact pill until triggered by hover, a global hotkey (`Alt + Space`), or clipboard activity—eliminating context-switching to browsers or terminals for everyday micro-tasks.

### Success Metrics (v1.0)
- **Idle RAM Footprint:** < 60 MB (WebView2 + Rust host).
- **Cold Startup Time:** < 1.5 seconds.
- **Interaction Latency:** < 50 ms from hotkey/hover to expanded pill.
- **Zero Disruption:** Never steals focus unexpectedly; never blocks fullscreen games or videos.

---

## 2. Target Persona & Scope
- **Primary User:** Windows-based full-stack, mobile, and systems developers who frequently juggle local servers, JSON/JWT payloads, CSS colors, and regexes.
- **In Scope (v1.0):** Floating Win32 pill container, Smart Clipboard Formatter, Localhost Port Killer, Quick Scratchpad & Regex Tester, Screen Color Picker.
- **Out of Scope (v1.0):** macOS/Linux support, cloud sync, plugin marketplace, media playback controls.

---

## 3. Island Interaction States
| State | Approximate Size (W x H) | Trigger | Behavior |
| :--- | :--- | :--- | :--- |
| **Dormant** | `160px x 32px` | Default / idle | Subtle dark pill at top-center; shows minimal status dot or active port count. Click-through outside pill bounds. |
| **Ambient Alert** | `260px x 40px` | Clipboard event (JSON/JWT/Base64) | Briefly expands for 4s with a 1-click action chip (e.g., *"Format JSON"*, *"Decode JWT"*). Auto-collapses if ignored. |
| **Quick Dock** | `360px x 52px` | Hover over Dormant pill | Reveals quick-launch icons for all core developer tools. |
| **Expanded Workspace** | `480px x 320px` | Click tool icon or press `Alt + Space` | Opens the active tool UI inside the morphed island. Collapses on `Esc` or clicking outside. |

---

## 4. Prioritized Feature Modules

### P0 — Core Shell & Win32 Windowing
- Top-center positioning on the primary monitor (DPI-aware).
- Frameless, transparent window with smooth CSS spring morphing.
- Hidden from Taskbar and `Alt + Tab` (`WS_EX_TOOLWINDOW`).
- Dynamic click-through (`WS_EX_TRANSPARENT`) for transparent margins around the pill.
- Global hotkey (`Alt + Space`) to toggle Expanded Workspace.
- System tray icon with *Settings*, *Launch at Startup*, and *Quit*.
- Fullscreen app detection to auto-hide when gaming or watching fullscreen video.

### P0 — Smart Clipboard Formatter
- Background clipboard listener detects:
  - **Minified/Raw JSON:** Pretty-print, minify, validate syntax, copy formatted output.
  - **JWT Tokens:** Decode Header & Payload (Base64URL), display expiration (`exp`) status.
  - **Base64 Strings:** 1-click decode/encode.
- Displays an Ambient Alert chip when a supported payload is copied.

### P0 — Localhost Port Killer
- Scans active listening TCP ports on `127.0.0.1` / `0.0.0.0` (e.g., `3000`, `5173`, `8080`, `8000`).
- Displays Port, PID, and Process Name (e.g., `node.exe`, `python.exe`).
- 1-click **Kill** button to terminate hung dev servers safely (blocks critical OS processes).

### P1 — Quick Scratchpad & Regex Tester
- **Scratchpad:** Persistent local-storage quick notes (auto-saved) with instant copy/clear.
- **Regex Tester:** Input pattern + flags (`g`, `i`, `m`) and test against clipboard text or pasted sample with live match highlighting.

### P1 — Screen Color Picker
- Eyedropper tool that samples the pixel under the cursor anywhere on screen.
- Displays live zoom preview and copies `HEX`, `RGB`, or `HSL` directly to clipboard.

### P2 — CLI / Docker / ADB Watchers (Post-MVP)
- Compact status pills in the Dormant/Quick Dock state showing running Docker containers or connected `adb` devices.

---

## 5. Development Roadmap
- **Phase 1 (Week 1):** Tauri v2 scaffold, Win32 transparent/topmost/toolwindow/click-through shell, state machine & morphing animations.
- **Phase 2 (Week 2):** Smart Clipboard Formatter (JSON, JWT, Base64) + Ambient Alert trigger.
- **Phase 3 (Week 3):** Localhost Port Killer (TCP listener scan + safe process termination).
- **Phase 4 (Week 4):** Quick Scratchpad, Regex Tester, Screen Color Picker, fullscreen suppression, and system tray polish.
