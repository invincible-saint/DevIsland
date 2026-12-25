# System Architecture & IPC Contract (ARCHITECTURE.md)

## 1. Repository Structure
```text
DevIsland/
├── README.md
├── package.json
├── docs/
│   ├── PRD.md                    # Product Requirements Document
│   ├── GEMINI.md                 # Antigravity workspace rules
│   └── ARCHITECTURE.md           # This file
├── src/                          # React + TypeScript Frontend
│   ├── main.tsx
│   ├── App.tsx                   # Root event wiring, Settings & active tool router
│   ├── lib/
│   │   └── tauri.ts              # Typed wrappers around invoke(), emit(), and listen()
│   ├── store/
│   │   └── useIslandStore.ts     # UI state, clipboard history, telemetry & keep-awake state
│   ├── components/
│   │   ├── IslandShell.tsx       # Animated pill container, hover/drop handlers & focus guard
│   │   └── AlertChip.tsx         # Ambient clipboard notification bar
│   └── modules/
│       ├── ClipboardTool.tsx     # History + JSON (Tree/Raw) / JWT / Base64 / Timestamp / URL / Cron
│       ├── PortKillerTool.tsx    # Active localhost ports, context, pin, open-in-browser & kill
│       ├── ScratchpadTool.tsx    # Multi-tab persistent notepad & Regex tester/replacer
│       ├── ColorPickerTool.tsx   # Eyedropper, Tailwind class match & WCAG contrast checker
│       ├── SystemStatsTool.tsx   # Live Network rx/tx, Ping, GPU utilization & VRAM panel
│       ├── MediaConverterTool.tsx # Local Image Converter & SVG Optimizer / JSX Converter
│       └── HostsTool.tsx         # # dev-island hosts switcher with UAC Save
└── src-tauri/                    # Rust Backend
    ├── Cargo.toml
    ├── tauri.conf.json           # Transparent, frameless, alwaysOnTop window config
    ├── capabilities/
    │   └── default.json          # Tauri v2 ACL permissions
    └── src/
        ├── main.rs               # App entry, tray setup, global shortcut, watchers & Exit reset
        ├── commands.rs           # All #[tauri::command] IPC handlers
        ├── win32/
        │   ├── mod.rs
        │   ├── window.rs         # WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE, hit-tester, DPI positioning
        │   ├── fullscreen.rs     # Active fullscreen window detection
        │   ├── color_picker.rs   # Screen pixel sampling, WH_MOUSE_LL pick & Tailwind matching
        │   ├── gpu.rs            # DXGI IDXGIAdapter3 VRAM + PDH GPU utilization counters
        │   └── power.rs          # Dedicated thread SetThreadExecutionState Keep-Awake manager
        └── services/
            ├── mod.rs
            ├── clipboard.rs      # Background clipboard watcher, privacy filter & classifier
            ├── ports.rs          # IPv4/IPv6 TCP port-to-PID + command-line context & kill guard
            ├── telemetry.rs      # sysinfo network rx/tx, 1.1.1.1:443 ping & GPU batch emitter
            ├── image_converter.rs # Async-offloaded image format conversion & dropped file reader
            └── hosts.rs          # # dev-island hosts parser/validator & UAC backup-and-copy save
```

---

## 2. Rust ↔ Frontend IPC Contract

All frontend calls must go through `src/lib/tauri.ts` using these exact command names and payload types.

### Window & Shell Commands
| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `set_click_through` | `{ ignore: boolean }` | `Result<(), String>` | Toggles `WS_EX_TRANSPARENT` on the island HWND so transparent margins pass clicks through. |
| `resize_island` | `{ width: number, height: number }` | `Result<(), String>` | Resizes and re-centers the window at the top of the primary monitor (DPI-aware). |
| `focus_island` | *(none)* | `Result<(), String>` | Captures the external foreground HWND, removes `WS_EX_NOACTIVATE`, and focuses the island when entering `expanded`. |
| `hide_island` | *(none)* | `Result<(), String>` | Re-applies `WS_EX_NOACTIVATE`, updates click-through, and restores focus to the previous external window. |
| `set_keep_awake` | `{ enabled: boolean }` | `Result<bool, String>` | Calls `SetThreadExecutionState` on a dedicated power thread (`ES_CONTINUOUS \| ES_SYSTEM_REQUIRED \| ES_DISPLAY_REQUIRED` or `ES_CONTINUOUS`). |

### Localhost Port Killer & Hosts Commands
| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `get_active_ports` | *(none)* | `Result<PortInfo[], String>` | Returns listening IPv4/IPv6 TCP ports on localhost with PID, process name, and command-line context. |
| `kill_process` | `{ pid: number }` | `Result<(), String>` | Safely terminates a user-space process by PID. Rejects protected OS processes and DevIsland itself. |
| `open_localhost_url` | `{ port: number }` | `Result<(), String>` | Opens `http://localhost:<port>` in the default Windows browser via `ShellExecuteW`. |
| `get_hosts_entries` | *(none)* | `Result<HostsEntry[], String>` | Parses `# dev-island`-tagged entries from `C:\Windows\System32\drivers\etc\hosts`. |
| `save_hosts_entries` | `{ entries: HostsEntry[] }` | `Result<(), String>` | Preserves non-tagged lines, writes temp file, creates `hosts.bak`, and copies to `hosts` via one elevated PowerShell `RunAs` call. |

**`PortInfo` & `HostsEntry` Types:**
```ts
export interface PortInfo {
  port: number;
  pid: number;
  processName: string;
  protocol: "TCP";
  context: string | null;
}

export interface HostsEntry {
  id: string;
  ip: string;
  hostname: string;
  enabled: boolean;
}
```

### Clipboard, Color Picker & Media Commands
| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `get_clipboard_text` | *(none)* | `Result<string, String>` | Reads current UTF-8 text from the Windows clipboard. |
| `set_clipboard_text` | `{ text: string }` | `Result<(), String>` | Writes UTF-8 text to the Windows clipboard (suppresses self-triggered Ambient Alert). |
| `pick_screen_color` | *(none)* | `Result<ColorResult, String>` | Samples the pixel color at the current cursor position and computes nearest Tailwind CSS class. |
| `pick_color_on_click` | *(none)* | `Result<ColorResult, String>` | Waits for a left-click anywhere on screen (`WH_MOUSE_LL` swallows the click), emits live `island://color-preview`, and returns the sampled `ColorResult`. |
| `convert_image` | `{ inputPath: string, format: ImageFormat, quality: number }` | `Result<ConvertResult, String>` | Converts an image via the `image` crate on `spawn_blocking`, saving next to the source file. |
| `read_dropped_text_file` | `{ path: string }` | `Result<string, String>` | Reads dropped `.json` or `.svg` text files (size-capped) for Dormant pill drag-and-drop. |

**`ColorResult` & `ConvertResult` Types:**
```ts
export interface ColorResult {
  hex: string;       // e.g. "#1E293B"
  rgb: string;       // e.g. "rgb(30, 41, 59)"
  hsl: string;       // e.g. "hsl(217, 33%, 17%)"
  tailwind: string;  // e.g. "slate-800"
}

export type ImageFormat = "webp" | "avif" | "png" | "jpg";

export interface ConvertResult {
  outputPath: string;
  originalBytes: number;
  convertedBytes: number;
}
```

---

## 3. Tauri Events (`tauri::Emitter` / `tauri::Listener`)

| Event Name | Direction | Payload Type | Trigger |
| :--- | :--- | :--- | :--- |
| `island://toggle-hotkey` | Backend → Frontend | `void` | User presses global hotkey (`Alt + Space`) or Tray *Toggle Island*. |
| `island://open-settings` | Backend → Frontend | `void` | User selects *Settings* from the system tray menu. |
| `island://clipboard-detected` | Backend → Frontend | `{ kind: "json" \| "jwt" \| "base64" \| "timestamp" \| "url" \| "cron", preview: string }` | Background clipboard watcher detects a supported developer payload (excluding password-manager protected copies). |
| `island://clipboard-changed` | Backend → Frontend | `{ text: string, kind: "json" \| "jwt" \| "base64" \| "timestamp" \| "url" \| "cron" \| "text", preview: string, timestamp: number }` | Any non-sensitive text is copied to the clipboard, feeding local history. |
| `island://fullscreen-changed` | Backend → Frontend | `{ isFullscreen: boolean }` | Foreground window enters or exits fullscreen mode. |
| `island://cursor-hover` | Backend → Frontend | `boolean` | Win32 cursor hit-tester detects pointer entering or leaving the visible pill bounds. |
| `island://pill-bounds` | Frontend → Backend | `{ width: number, height: number }` | Frontend notifies Rust of the current morphed pill dimensions for accurate cursor hit-testing. |
| `island://color-preview` | Backend → Frontend | `ColorResult` | Live color sample streamed while hovering during `pick_color_on_click`. |
| `island://telemetry-update` | Backend → Frontend | `TelemetryUpdate` | Batched every ~1.5s with `rxBytesPerSec`, `txBytesPerSec`, `pingMs`, `gpuName`, `gpuUtilization`, `vramUsedBytes`, and `vramTotalBytes`. Paused when fullscreen. |

---

## 4. Key Implementation Notes
- **Click-Through & Smart Focus Protection:** Keep the Tauri window sized to the maximum expanded bounding box (`540x370` logical px) with `WS_EX_NOACTIVATE` applied during `dormant`, `alert`, and `dock` states so hovering never steals focus. `win32/window.rs` runs a lightweight cursor hit-tester (`GetCursorPos` vs. DPI-scaled pill bounds) to disable `WS_EX_TRANSPARENT` when the pointer enters the pill (enabling hover and clicks) and re-enable it on leave. Focus is acquired only via `focus_island()` when clicking a tool or pressing `Alt + Space`.
- **Drag-and-Drop:** `dragDropEnabled: true` (default) in `tauri.conf.json` lets Tauri's `onDragDropEvent` deliver real filesystem `paths` for `.png`/`.jpg`/`.webp`/`.avif`/`.svg`/`.json` drops onto the Dormant pill once the cursor hit-tester clears `WS_EX_TRANSPARENT`.
- **Win32 `unsafe` Isolation:** All `unsafe` Win32/DXGI/PDH/power FFI calls (`window.rs`, `fullscreen.rs`, `color_picker.rs`, `gpu.rs`, `power.rs`) reside strictly inside `src-tauri/src/win32/`.
- **Clipboard Privacy:** `clipboard.rs` checks `ExcludeClipboardContentFromMonitorProcessing` (and `CanIncludeInClipboardHistory`) via `RegisterClipboardFormatW` / `IsClipboardFormatAvailable` so password-manager copies never emit alerts or enter history.
- **Protected Processes & Hosts Safety:** `ports.rs` blocks critical Windows processes (`System`, `System Idle Process`, `Registry`, `smss.exe`, `csrss.exe`, `wininit.exe`, `services.exe`, `lsass.exe`, `svchost.exe`, `explorer.exe`), PID `0`, PID `4`, and DevIsland itself. `hosts.rs` only parses/updates `# dev-island`-tagged entries and always creates `hosts.bak` before replacing `hosts`.
