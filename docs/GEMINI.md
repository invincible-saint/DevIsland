# DevIsland for Windows — Workspace Rules (GEMINI.md)

## Project Identity
DevIsland is a lightweight, always-on-top Windows utility modeled after a "Dynamic Island" pill at the top-center of the primary display. It provides instant developer micro-tools (Smart Clipboard Formatter & History, Localhost Port Killer, Quick Scratchpad & Regex Tester, Screen Color Picker & Contrast Checker) with minimal RAM footprint.

## Tech Stack (Strict)
- **Framework:** Tauri v2 (Rust backend + WebView2 frontend). **Never use Electron.**
- **Tauri Plugins:** `tauri-plugin-global-shortcut`, `tauri-plugin-autostart`.
- **Frontend:** React 18+, TypeScript (strict mode), Vite, Tailwind CSS, Lucide React icons.
- **Backend:** Rust (stable), `windows` crate (Win32/DXGI/PDH APIs), `sysinfo`, `image`, `serde` / `serde_json`, `tokio` (async runtime).
- **Target OS:** Windows 10 (21H2+) and Windows 11.

## Hard Architectural Constraints
1. **Windowing, Click-Through & Smart Focus Protection:**
   - The window must be frameless (`decorations: false`), transparent (`transparent: true`), and always-on-top (`HWND_TOPMOST`).
   - Hide the window from the taskbar and `Alt + Tab` switcher using `WS_EX_TOOLWINDOW`.
   - Implement dynamic click-through (`WS_EX_TRANSPARENT`) paired with Win32 cursor hit-testing (`GetCursorPos`) so transparent areas around the pill pass mouse events through while the pill responds to hover and clicks.
   - Enforce Smart Focus Protection (`WS_EX_NOACTIVATE`): hovering into the Quick Dock must never steal keyboard focus from the active window; acquire focus only when a tool is clicked or `Alt + Space` is pressed, and restore prior focus on collapse.
   - Auto-hide or suppress the island when a fullscreen exclusive/borderless application (e.g., games, fullscreen video) is active.
2. **Performance & Threading:**
   - Never block the Rust main/UI thread. Run port scanning, process inspection/termination, and clipboard polling on background async tasks or dedicated threads.
   - Target idle RAM usage under 60 MB and near-zero idle CPU (<1%).
3. **IPC Contract:**
   - All Rust `#[tauri::command]` signatures and TypeScript `invoke()` calls must strictly match `docs/ARCHITECTURE.md`.
   - Use strongly typed payloads (`#[serde(rename_all = "camelCase")]`) and return `Result<T, String>` from all Tauri commands.
4. **Safety & Privacy:**
   - Never kill critical Windows system processes (e.g., `System`, `System Idle Process`, `Registry`, `svchost.exe`, `csrss.exe`, `wininit.exe`, `services.exe`, `lsass.exe`, `explorer.exe`) in the Port Killer.
   - Respect Windows `ExcludeClipboardContentFromMonitorProcessing` (and `CanIncludeInClipboardHistory`) so passwords copied from password managers are ignored and never trigger alerts or enter clipboard history.
   - In the `hosts` switcher, only modify lines tagged with `# dev-island`, validate all IP/hostname inputs, and create a `hosts.bak` backup before elevated replacement.
   - Keep all `unsafe` Win32/DXGI/PDH FFI calls strictly inside `src-tauri/src/win32/`.

## Verification Commands
Run these commands to verify changes before completing any task:
- **Frontend typecheck & build:** `npm run build`
- **Rust check:** `cargo check --manifest-path src-tauri/Cargo.toml`
- **Rust tests:** `cargo test --manifest-path src-tauri/Cargo.toml`
- **Dev server (manual/smoke check):** `npm run tauri dev`

## Coding Conventions
- Keep React components modular inside `src/components/` and feature modules inside `src/modules/`.
- Keep Win32 FFI calls isolated in `src-tauri/src/win32/` (and OS service wrappers in `src-tauri/src/services/`) so the rest of the Rust codebase stays clean and testable.
- Prefer smooth CSS transitions (`cubic-bezier(0.22, 1, 0.36, 1)`) for pill morphing states.
