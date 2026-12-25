# DevIsland for Windows — Workspace Rules (GEMINI.md)

## Project Identity
DevIsland is a lightweight, always-on-top Windows utility modeled after a "Dynamic Island" pill at the top-center of the primary display. It provides instant developer micro-tools (Smart Clipboard Formatter, Localhost Port Killer, Quick Scratchpad & Regex Tester, Screen Color Picker) with minimal RAM footprint.

## Tech Stack (Strict)
- **Framework:** Tauri v2 (Rust backend + WebView2 frontend). **Never use Electron.**
- **Frontend:** React 18+, TypeScript (strict mode), Vite, Tailwind CSS, Lucide React icons.
- **Backend:** Rust (stable), `windows` crate (Win32 APIs), `serde` / `serde_json`, `tokio` (async runtime).
- **Target OS:** Windows 10 (21H2+) and Windows 11.

## Hard Architectural Constraints
1. **Windowing & Win32 Behavior:**
   - The window must be frameless (`decorations: false`), transparent (`transparent: true`), and always-on-top (`HWND_TOPMOST`).
   - Hide the window from the taskbar and `Alt + Tab` switcher using `WS_EX_TOOLWINDOW`.
   - Implement dynamic click-through (`WS_EX_TRANSPARENT`) so transparent areas around the pill pass mouse events to underlying windows when idle.
   - Auto-hide or suppress the island when a fullscreen exclusive/borderless application (e.g., games, fullscreen video) is active.
2. **Performance & Threading:**
   - Never block the Rust main/UI thread. Run port scanning, process termination, and clipboard polling on background async tasks or dedicated threads.
   - Target idle RAM usage under 60 MB and near-zero idle CPU (<1%).
3. **IPC Contract:**
   - All Rust `#[tauri::command]` signatures and TypeScript `invoke()` calls must strictly match `docs/ARCHITECTURE.md`.
   - Use strongly typed payloads and return `Result<T, String>` from all Tauri commands.
4. **Safety:**
   - Never kill critical Windows system processes (e.g., `System`, `svchost.exe`, `csrss.exe`, `wininit.exe`) in the Port Killer.

## Verification Commands
Run these commands to verify changes before completing any task:
- **Frontend typecheck & build:** `npm run build`
- **Rust check:** `cargo check --manifest-path src-tauri/Cargo.toml`
- **Rust tests:** `cargo test --manifest-path src-tauri/Cargo.toml`
- **Dev server (manual/smoke check):** `npm run tauri dev`

## Coding Conventions
- Keep React components modular inside `src/components/` and feature modules inside `src/modules/`.
- Keep Win32 FFI calls isolated in `src-tauri/src/win32/` so the rest of the Rust codebase stays clean and testable.
- Prefer smooth CSS transitions (`cubic-bezier(0.22, 1, 0.36, 1)`) for pill morphing states.
