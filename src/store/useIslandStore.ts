import { useSyncExternalStore } from "react";
import type {
  ClipboardChangedPayload,
  ClipboardDetectedPayload,
  ClipboardHistoryKind,
  TelemetryUpdate,
} from "../lib/tauri";

export type IslandMode = "dormant" | "alert" | "dock" | "expanded";
export type ActiveTool =
  | "clipboard"
  | "ports"
  | "scratchpad"
  | "color"
  | "stats"
  | "media"
  | "hosts"
  | "settings";

export interface ClipboardHistoryItem {
  id: string;
  text: string;
  kind: ClipboardHistoryKind;
  preview: string;
  timestamp: number;
  pinned: boolean;
}

export interface DroppedPayload {
  kind: "json" | "base64";
  text: string;
  filename?: string;
}

export type DroppedMediaPayload =
  | { kind: "image"; path: string }
  | { kind: "svg"; text: string; filename?: string };

export interface IslandState {
  mode: IslandMode;
  activeTool: ActiveTool;
  isFullscreen: boolean;
  clipboardAlert: ClipboardDetectedPayload | null;
  clipboardHistory: ClipboardHistoryItem[];
  droppedPayload: DroppedPayload | null;
  droppedMedia: DroppedMediaPayload | null;
  activePortCount: number | null;
  isPickingColor: boolean;
  telemetry: TelemetryUpdate | null;
  showTelemetryTicker: boolean;
  keepAwake: boolean;
}

const HISTORY_STORAGE_KEY = "devisland.clipboardHistory";
const TICKER_STORAGE_KEY = "devisland.showTelemetryTicker";
const MAX_HISTORY_ITEMS = 50;

function loadTickerPref(): boolean {
  try {
    const raw = localStorage.getItem(TICKER_STORAGE_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

function loadHistory(): ClipboardHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ClipboardHistoryItem =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as ClipboardHistoryItem).text === "string",
    );
  } catch {
    return [];
  }
}

function saveHistory(items: ClipboardHistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function sortHistory(items: ClipboardHistoryItem[]): ClipboardHistoryItem[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.timestamp - a.timestamp;
  });
}

const initialState: IslandState = {
  mode: "dormant",
  activeTool: "clipboard",
  isFullscreen: false,
  clipboardAlert: null,
  clipboardHistory: loadHistory(),
  droppedPayload: null,
  droppedMedia: null,
  activePortCount: null,
  isPickingColor: false,
  telemetry: null,
  showTelemetryTicker: loadTickerPref(),
  keepAwake: false,
};

let state: IslandState = initialState;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setState(updater: Partial<IslandState> | ((prev: IslandState) => IslandState)): void {
  state = typeof updater === "function" ? updater(state) : { ...state, ...updater };
  emit();
}

export const islandStore = {
  getState: (): IslandState => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  setMode: (mode: IslandMode): void => {
    setState({ mode });
  },

  openTool: (tool: ActiveTool): void => {
    setState({
      mode: "expanded",
      activeTool: tool,
      clipboardAlert: tool === "clipboard" ? state.clipboardAlert : null,
    });
  },

  collapse: (): void => {
    setState({
      mode: "dormant",
      clipboardAlert: null,
    });
  },

  toggleExpanded: (): void => {
    setState((prev) =>
      prev.mode === "expanded"
        ? { ...prev, mode: "dormant", clipboardAlert: null }
        : { ...prev, mode: "expanded", clipboardAlert: null },
    );
  },

  showAlert: (payload: ClipboardDetectedPayload): void => {
    setState((prev) => {
      if (prev.mode === "expanded") {
        return { ...prev, clipboardAlert: payload };
      }
      return {
        ...prev,
        mode: "alert",
        clipboardAlert: payload,
      };
    });
  },

  dismissAlert: (): void => {
    setState((prev) => ({
      ...prev,
      clipboardAlert: null,
      mode: prev.mode === "alert" ? "dormant" : prev.mode,
    }));
  },

  addClipboardHistory: (payload: ClipboardChangedPayload): void => {
    if (!payload.text.trim()) return;
    setState((prev) => {
      const existing = prev.clipboardHistory.find((item) => item.text === payload.text);
      const nextItem: ClipboardHistoryItem = {
        id: existing?.id ?? `${payload.timestamp}-${Math.random().toString(36).slice(2, 8)}`,
        text: payload.text,
        kind: payload.kind,
        preview: payload.preview,
        timestamp: payload.timestamp || Date.now(),
        pinned: existing?.pinned ?? false,
      };

      const filtered = prev.clipboardHistory.filter((item) => item.text !== payload.text);
      const next = sortHistory([nextItem, ...filtered]).slice(0, MAX_HISTORY_ITEMS);
      saveHistory(next);
      return { ...prev, clipboardHistory: next };
    });
  },

  togglePinClipboardItem: (id: string): void => {
    setState((prev) => {
      const next = sortHistory(
        prev.clipboardHistory.map((item) =>
          item.id === id ? { ...item, pinned: !item.pinned } : item,
        ),
      );
      saveHistory(next);
      return { ...prev, clipboardHistory: next };
    });
  },

  deleteClipboardItem: (id: string): void => {
    setState((prev) => {
      const next = prev.clipboardHistory.filter((item) => item.id !== id);
      saveHistory(next);
      return { ...prev, clipboardHistory: next };
    });
  },

  clearUnpinnedClipboardHistory: (): void => {
    setState((prev) => {
      const next = prev.clipboardHistory.filter((item) => item.pinned);
      saveHistory(next);
      return { ...prev, clipboardHistory: next };
    });
  },

  openDroppedPayload: (droppedPayload: DroppedPayload): void => {
    setState({
      mode: "expanded",
      activeTool: "clipboard",
      clipboardAlert: null,
      droppedPayload,
    });
  },

  clearDroppedPayload: (): void => {
    setState({ droppedPayload: null });
  },

  openDroppedMedia: (droppedMedia: DroppedMediaPayload): void => {
    setState({
      mode: "expanded",
      activeTool: "media",
      clipboardAlert: null,
      droppedMedia,
    });
  },

  clearDroppedMedia: (): void => {
    setState({ droppedMedia: null });
  },

  setFullscreen: (isFullscreen: boolean): void => {
    setState((prev) => ({
      ...prev,
      isFullscreen,
      mode: isFullscreen && prev.mode !== "dormant" ? "dormant" : prev.mode,
    }));
  },

  setActivePortCount: (activePortCount: number | null): void => {
    setState({ activePortCount });
  },

  setPickingColor: (isPickingColor: boolean): void => {
    setState({ isPickingColor });
  },

  setTelemetry: (telemetry: TelemetryUpdate): void => {
    setState({ telemetry });
  },

  setShowTelemetryTicker: (showTelemetryTicker: boolean): void => {
    try {
      localStorage.setItem(TICKER_STORAGE_KEY, String(showTelemetryTicker));
    } catch {
      // Ignore storage errors
    }
    setState({ showTelemetryTicker });
  },

  setKeepAwakeState: (keepAwake: boolean): void => {
    setState({ keepAwake });
  },
};

export function useIslandStore(): IslandState;
export function useIslandStore<T>(selector: (s: IslandState) => T): T;
export function useIslandStore<T>(selector?: (s: IslandState) => T): IslandState | T {
  const snapshot = useSyncExternalStore(islandStore.subscribe, islandStore.getState);
  return selector ? selector(snapshot) : snapshot;
}
