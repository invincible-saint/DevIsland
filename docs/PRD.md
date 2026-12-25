# Product Requirements Document: DevIsland for Windows

## 1. Product Vision & Goals
**DevIsland** is a native-feeling, floating developer utility dock anchored to the top-center of the Windows desktop. Inspired by the Dynamic Island paradigm, it stays out of the way as a compact pill until triggered by hover, drag-and-drop, a global hotkey (`Alt + Space`), or clipboard activity—eliminating context-switching to browsers or terminals for everyday micro-tasks.

### Success Metrics (v1.0)
- **Idle RAM Footprint:** < 60 MB (WebView2 + Rust host).
- **Cold Startup Time:** < 1.5 seconds.
- **Interaction Latency:** < 50 ms from hotkey/hover to expanded pill.
- **Zero Disruption:** Never steals keyboard focus on hover; never blocks fullscreen games or videos.

---

## 2. Target Persona & Scope
- **Primary User:** Windows-based full-stack, mobile, and systems developers who frequently juggle local servers, JSON/JWT payloads, timestamps, cron schedules, CSS colors, regexes, media assets, and local hostnames.
- **In Scope (v1.0):** Floating Win32 pill container with Smart Focus Protection & drag-and-drop, Smart Clipboard Formatter & History, Localhost Port Killer, Quick Scratchpad & Regex Tester, Screen Color Picker & Contrast Checker, Live System Telemetry (Network/Ping/GPU/VRAM), Image & SVG/JSX Converter, Keep-Awake Caffeine Toggle, Quick `hosts` File Switcher.
- **Out of Scope (v1.0):** macOS/Linux support, cloud sync, plugin marketplace, media playback controls.

---

## 3. Island Interaction States
| State | Approximate Size (W x H) | Trigger | Behavior |
| :--- | :--- | :--- | :--- |
| **Dormant** | `160px x 32px` (or `216px x 32px` with live ticker) | Default / idle | Subtle dark pill at top-center; shows status dot, optional live telemetry ticker (`↓ MB/s • GPU %`), Keep-Awake indicator, and active port count. Click-through outside pill bounds; accepts `.json`, `.svg`, and image drag-and-drop. |
| **Ambient Alert** | `260px x 40px` | Clipboard event (JSON/JWT/Base64/Timestamp/URL/Cron) | Briefly expands for 4s (pauses on hover) with a 1-click action chip. Auto-collapses if ignored. |
| **Quick Dock** | `440px x 52px` | Hover over Dormant pill | Reveals quick-launch icons for Clipboard, Ports, Notes/Regex, Picker, Stats, Media, Hosts, Keep-Awake toggle, and Settings without stealing focus from the active window. |
| **Expanded Workspace** | `520px x 350px` | Click tool icon, drop file, or press `Alt + Space` | Acquires focus and opens the active tool UI inside the morphed island. Collapses on `Esc` or clicking outside, returning focus to the prior window. |

---

## 4. Prioritized Feature Modules

### P0 — Core Shell & Win32 Windowing
- Top-center positioning on the primary monitor (DPI-aware).
- Frameless, transparent window with smooth CSS spring morphing (`cubic-bezier(0.22, 1, 0.36, 1)`).
- Hidden from Taskbar and `Alt + Tab` (`WS_EX_TOOLWINDOW`).
- Dynamic click-through (`WS_EX_TRANSPARENT`) paired with Win32 cursor hit-testing (`GetCursorPos`) so hover works reliably while transparent margins pass clicks through.
- **Smart Focus Protection:** `WS_EX_NOACTIVATE` prevents hovering into the Quick Dock from stealing keyboard focus; focus is acquired only when a tool is clicked or `Alt + Space` is pressed.
- **Drag-and-Drop onto Dormant Pill:** Dropping `.json` opens it formatted in the JSON viewer; dropping `.svg` opens the SVG Optimizer/JSX converter; dropping `.png`/`.jpg`/`.webp`/`.avif` opens the Image Converter.
- Global hotkey (`Alt + Space`) to toggle Expanded Workspace.
- System tray icon with *Toggle Island*, *Settings*, *Launch at Startup*, and *Quit DevIsland*.
- Fullscreen app detection to auto-hide when gaming or watching fullscreen video (also pauses background telemetry polling).

### P0 — Smart Clipboard Formatter & History
- Background clipboard listener ignores sensitive password-manager entries (`ExcludeClipboardContentFromMonitorProcessing` / `CanIncludeInClipboardHistory`).
- **Persistent Clipboard History:** Stores up to 50 copied items locally (`localStorage`) with search, type filter, pin/unpin, delete, 1-click re-copy, and open-in-formatter actions.
- Detects and provides Ambient Alert + dedicated inspection views for:
  - **JSON:** Pretty-print, minify, validate syntax, and interactive Tree view with click-to-copy JSON path (e.g., `data.user.roles`) or primitive value.
  - **JWT Tokens:** Decode Header & Payload (Base64URL), display expiration (`exp`) status.
  - **Base64 Strings:** 1-click decode/encode UTF-8.
  - **Unix Timestamps:** Auto-detect seconds/milliseconds and display Local, UTC ISO-8601, and relative time.
  - **URLs with Query Strings:** Parse origin/path and decode query parameters into a copyable key-value table.
  - **Cron Expressions:** Validate 5-field cron syntax and translate into a plain-English schedule description.

### P0 — Localhost Port Killer
- Scans active listening IPv4 and IPv6 TCP ports on `127.0.0.1` / `0.0.0.0` / `::1` / `::`.
- Displays Port, PID, Process Name, and runtime/project context parsed from the process command line (e.g., `node.exe (DevIsland • vite)`).
- **Pin Favorite Ports:** Starred ports persist locally and stay sorted at the top of the list.
- **1-Click Open in Browser:** Launches `http://localhost:<port>` in the default browser alongside the **Kill** button.
- 1-click **Kill** button to terminate hung dev servers safely (blocks critical OS processes).

### P1 — Quick Scratchpad & Regex Tester
- **Multi-Tab Scratchpad:** 4–5 persistent local-storage mini tabs (auto-saved) with instant copy/clear so snippets stay separated.
- **Regex Tester:** Input pattern + flags (`g`, `i`, `m`) and test against clipboard text or sample input with live match highlighting, plus a **Replace** input field with live transformed preview and 1-click copy.

### P1 — Screen Color Picker & Contrast Checker
- Eyedropper tool that samples any element on screen when clicked (with live hover preview and click-swallowing so underlying UI isn't triggered, plus 2-second delayed pick), with persistent recent color history.
- Displays swatch and 1-click copy for `HEX`, `RGB`, `HSL`, and nearest **Tailwind CSS** color class (e.g., `sky-500`, `slate-800`).
- **Quick Contrast Check Mode:** Compares two picked/entered colors and displays their WCAG 2.1 contrast ratio along with AA Normal, AA Large, and AAA Normal pass/fail badges.

### P1 — Live System Telemetry (Network, Ping, GPU & VRAM)
- Background `sysinfo` network sampler (`rx/tx` bytes/sec) + TCP connect latency probe to `1.1.1.1:443` every 5 seconds.
- Win32 DXGI (`IDXGIAdapter3::QueryVideoMemoryInfo`) + PDH GPU engine counter monitor for GPU utilization (%) and VRAM used/total.
- Emits batched `island://telemetry-update` every ~1.5s and pauses automatically during fullscreen apps.
- Optional compact ticker on the Dormant pill (`↓ 4.2 MB/s • GPU 32%`) and a full **System Stats** panel in the Expanded workspace.

### P1 — Image Converter & SVG/JSX Optimizer
- **Image Converter:** Converts `.png`, `.jpg`, `.webp`, `.avif` files locally on background threads (`tokio::task::spawn_blocking`) and saves next to the source file with size-comparison stats.
- **SVG Optimizer & JSX Converter:** Strips comments, XML metadata, and redundant editor attributes in TypeScript, converts `class` → `className` and kebab-case attributes → `camelCase`, and provides 1-click copy for Minified SVG and React JSX/TSX with byte savings.

### P1 — Keep-Awake / Caffeine Toggle
- 1-click toggle in the Quick Dock (`SetThreadExecutionState` on a dedicated power thread) to keep Windows display and system awake, with a Dormant pill indicator and automatic reset to `ES_CONTINUOUS` when disabled or on app exit.

### P1 — Quick `hosts` File Switcher
- Reads and manages only `# dev-island`-tagged entries in `C:\Windows\System32\drivers\etc\hosts`, leaving all existing system lines untouched.
- Creates a `hosts.bak` backup and applies edits via a single UAC-elevated PowerShell `RunAs` step on Save.

### P2 — CLI / Docker / ADB Watchers (Post-MVP)
- Compact status pills in the Dormant/Quick Dock state showing running Docker containers or connected `adb` devices.
