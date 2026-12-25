import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface PortInfo {
  port: number;
  pid: number;
  processName: string;
  protocol: "TCP";
}

export interface ColorResult {
  hex: string;
  rgb: string;
  hsl: string;
}

export type ClipboardKind = "json" | "jwt" | "base64";
export type ClipboardHistoryKind = ClipboardKind | "text";

export interface ClipboardDetectedPayload {
  kind: ClipboardKind;
  preview: string;
}

export interface ClipboardChangedPayload {
  text: string;
  kind: ClipboardHistoryKind;
  preview: string;
  timestamp: number;
}

export interface FullscreenChangedPayload {
  isFullscreen: boolean;
}

// Window & Shell Commands
export async function setClickThrough(ignore: boolean): Promise<void> {
  return invoke<void>("set_click_through", { ignore });
}

export async function resizeIsland(width: number, height: number): Promise<void> {
  return invoke<void>("resize_island", { width, height });
}

export async function hideIsland(): Promise<void> {
  return invoke<void>("hide_island");
}

// Localhost Port Killer Commands
export async function getActivePorts(): Promise<PortInfo[]> {
  return invoke<PortInfo[]>("get_active_ports");
}

export async function killProcess(pid: number): Promise<void> {
  return invoke<void>("kill_process", { pid });
}

// Clipboard & Color Picker Commands
export async function getClipboardText(): Promise<string> {
  return invoke<string>("get_clipboard_text");
}

export async function setClipboardText(text: string): Promise<void> {
  return invoke<void>("set_clipboard_text", { text });
}

export async function pickScreenColor(): Promise<ColorResult> {
  return invoke<ColorResult>("pick_screen_color");
}

// Backend -> Frontend Event Listeners
export async function onToggleHotkey(handler: () => void): Promise<UnlistenFn> {
  return listen("island://toggle-hotkey", () => {
    handler();
  });
}

export async function onClipboardDetected(
  handler: (payload: ClipboardDetectedPayload) => void,
): Promise<UnlistenFn> {
  return listen<ClipboardDetectedPayload>("island://clipboard-detected", (event) => {
    handler(event.payload);
  });
}

export async function onClipboardChanged(
  handler: (payload: ClipboardChangedPayload) => void,
): Promise<UnlistenFn> {
  return listen<ClipboardChangedPayload>("island://clipboard-changed", (event) => {
    handler(event.payload);
  });
}

export async function onCursorHover(
  handler: (inside: boolean) => void,
): Promise<UnlistenFn> {
  return listen<boolean>("island://cursor-hover", (event) => {
    handler(event.payload);
  });
}

export async function emitPillBounds(width: number, height: number): Promise<void> {
  return emit("island://pill-bounds", { width, height });
}

export async function onFullscreenChanged(
  handler: (payload: FullscreenChangedPayload) => void,
): Promise<UnlistenFn> {
  return listen<FullscreenChangedPayload>("island://fullscreen-changed", (event) => {
    handler(event.payload);
  });
}
