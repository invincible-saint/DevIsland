import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface PortInfo {
  port: number;
  pid: number;
  processName: string;
  protocol: "TCP";
  context: string | null;
}

export interface ColorResult {
  hex: string;
  rgb: string;
  hsl: string;
  tailwind: string;
}

export type ClipboardKind = "json" | "jwt" | "base64" | "timestamp" | "url" | "cron";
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

export type ImageFormat = "webp" | "avif" | "png" | "jpg";

export interface ConvertResult {
  outputPath: string;
  originalBytes: number;
  convertedBytes: number;
}

export interface HostsEntry {
  id: string;
  ip: string;
  hostname: string;
  enabled: boolean;
}

export interface FullscreenChangedPayload {
  isFullscreen: boolean;
}

export interface TelemetryUpdate {
  rxBytesPerSec: number;
  txBytesPerSec: number;
  pingMs: number | null;
  gpuName: string | null;
  gpuUtilization: number | null;
  vramUsedBytes: number;
  vramTotalBytes: number;
}

// Window & Shell Commands
export async function setClickThrough(ignore: boolean): Promise<void> {
  return invoke<void>("set_click_through", { ignore });
}

export async function resizeIsland(width: number, height: number): Promise<void> {
  return invoke<void>("resize_island", { width, height });
}

export async function focusIsland(): Promise<void> {
  return invoke<void>("focus_island");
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

export async function openLocalhostUrl(port: number): Promise<void> {
  return invoke<void>("open_localhost_url", { port });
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

export async function pickColorOnClick(): Promise<ColorResult> {
  return invoke<ColorResult>("pick_color_on_click");
}

export async function convertImage(
  inputPath: string,
  format: ImageFormat,
  quality: number,
): Promise<ConvertResult> {
  return invoke<ConvertResult>("convert_image", { inputPath, format, quality });
}

export async function readDroppedTextFile(path: string): Promise<string> {
  return invoke<string>("read_dropped_text_file", { path });
}

export async function setKeepAwake(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_keep_awake", { enabled });
}

export async function getHostsEntries(): Promise<HostsEntry[]> {
  return invoke<HostsEntry[]>("get_hosts_entries");
}

export async function saveHostsEntries(entries: HostsEntry[]): Promise<void> {
  return invoke<void>("save_hosts_entries", { entries });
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

export async function onColorPreview(
  handler: (payload: ColorResult) => void,
): Promise<UnlistenFn> {
  return listen<ColorResult>("island://color-preview", (event) => {
    handler(event.payload);
  });
}

export async function onTelemetryUpdate(
  handler: (payload: TelemetryUpdate) => void,
): Promise<UnlistenFn> {
  return listen<TelemetryUpdate>("island://telemetry-update", (event) => {
    handler(event.payload);
  });
}
