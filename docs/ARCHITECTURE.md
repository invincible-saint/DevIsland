# System Architecture & IPC Contract (ARCHITECTURE.md)

## 1. Repository Structure
```text
dev-island/
├── GEMINI.md                   # Antigravity workspace rules
├── docs/
│   ├── PRD.md                  # Product Requirements Document
│   └── ARCHITECTURE.md         # This file
├── src/                        # React + TypeScript Frontend
│   ├── main.tsx
│   ├── App.tsx                 # Root Island state machine & morphing container
│   ├── lib/
│   │   └── tauri.ts            # Typed wrappers around invoke() and listen()
│   ├── store/
│   │   └── useIslandStore.ts   # UI state (dormant | alert | dock | expanded, activeTool)
│   ├── components/
│   │   ├── IslandShell.tsx     # Animated pill container + hit-test mouse handlers
│   │   └── AlertChip.tsx       # Ambient clipboard notification bar
│   └── modules/
│       ├── ClipboardTool.tsx   # JSON / JWT / Base64 formatter
│       ├── PortKillerTool.tsx  # Active localhost ports list & kill action
│       ├── ScratchpadTool.tsx  # Persistent notepad & Regex tester
│       └── ColorPickerTool.tsx # Eyedropper trigger & HEX/RGB/HSL history
└── src-tauri/                  # Rust Backend
    ├── Cargo.toml
    ├── tauri.conf.json         # Transparent, frameless, alwaysOnTop window config
    └── src/
        ├── main.rs             # App entry, tray setup, global shortcut registration
        ├── commands.rs         # All #[tauri::command] IPC handlers
        ├── win32/
        │   ├── mod.rs
        │   ├── window.rs       # WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, top-center DPI positioning
        │   ├── fullscreen.rs   # Active fullscreen window detection
        │   └── color_picker.rs # Screen pixel sampling (GetDC / GetPixel)
        └── services/
            ├── mod.rs
            ├── clipboard.rs    # Background clipboard watcher & payload classifier
            └── ports.rs        # TCP port-to-PID mapping & safe process termination
```

---

## 2. Rust ↔ Frontend IPC Contract

All frontend calls must go through `src/lib/tauri.ts` using these exact command names and payload types.

### Window & Shell Commands
| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `set_click_through` | `{ ignore: boolean }` | `Result<(), String>` | Toggles `WS_EX_TRANSPARENT` on the island HWND so transparent margins pass clicks through. |
| `resize_island` | `{ width: number, height: number }` | `Result<(), String>` | Resizes and re-centers the window at the top of the primary monitor (DPI-aware). |
| `hide_island` | *(none)* | `Result<(), String>` | Collapses/hides the expanded state and returns focus to the previous window. |

### Localhost Port Killer Commands
| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `get_active_ports` | *(none)* | `Result<PortInfo[], String>` | Returns listening TCP ports on localhost with PID and process name. |
| `kill_process` | `{ pid: number }` | `Result<(), String>` | Safely terminates a user-space process by PID. Rejects protected OS processes. |

**`PortInfo` Type:**
```ts
export interface PortInfo {
  port: number;
  pid: number;
  processName: string;
  protocol: "TCP";
}
```

### Clipboard & Color Picker Commands
| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `get_clipboard_text` | *(none)* | `Result<string, String>` | Reads current UTF-8 text from the Windows clipboard. |
| `set_clipboard_text` | `{ text: string }` | `Result<(), String>` | Writes UTF-8 text to the Windows clipboard. |
| `pick_screen_color` | *(none)* | `Result<ColorResult, String>` | Samples the pixel color at the current cursor position. |

**`ColorResult` Type:**
```ts
export interface ColorResult {
  hex: string;   // e.g. "#1E293B"
  rgb: string;   // e.g. "rgb(30, 41, 59)"
  hsl: string;   // e.g. "hsl(217, 33%, 17%)"
}
```

---

## 3. Backend → Frontend Events (`tauri::Emitter`)

| Event Name | Payload Type | Trigger |
| :--- | :--- | :--- |
| `island://toggle-hotkey` | `void` | User presses global hotkey (`Alt + Space`). |
| `island://clipboard-detected` | `{ kind: "json" \| "jwt" \| "base64", preview: string }` | Background clipboard watcher detects a supported developer payload. |
| `island://fullscreen-changed` | `{ isFullscreen: boolean }` | Foreground window enters or exits fullscreen mode. |

---

## 4. Key Implementation Notes
- **Click-Through Strategy:** Keep the Tauri window sized to the maximum expanded bounding box (or dynamically resize on state change) and toggle `set_click_through(true)` whenever the cursor leaves the visible pill DOM element, and `set_click_through(false)` on mouse enter.
- **Protected Processes:** `ports.rs` must maintain a denylist (`System`, `Registry`, `smss.exe`, `csrss.exe`, `wininit.exe`, `services.exe`, `lsass.exe`, `svchost.exe`, `explorer.exe`) and return an error if termination is attempted.
