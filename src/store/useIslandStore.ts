import { useSyncExternalStore } from "react";
import type {
  ClipboardChangedPayload,
  ClipboardDetectedPayload,
  ClipboardHistoryKind,
} from "../lib/tauri";

export type IslandMode = "dormant" | "alert" | "dock" | "expanded";
export type ActiveTool = "clipboard" | "ports" | "scratchpad" | "color" | "settings";

export interface ClipboardHistoryItem {
  id: string;
  text: string;
  kind: ClipboardHistoryKind;
  preview: string;
  timestamp: number;
  pinned: boolean;
}

export interface IslandState {
  mode: IslandMode;
  activeTool: ActiveTool;
  isFullscreen: boolean;
  clipboardAlert: ClipboardDetectedPayload | null;
  clipboardHistory: ClipboardHistoryItem[];
  activePortCount: number | null;
}

const HISTORY_STORAGE_KEY = "devisland.clipboardHistory";
const MAX_HISTORY_ITEMS = 50;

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
  activePortCount: null,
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
};

export function useIslandStore(): IslandState;
export function useIslandStore<T>(selector: (s: IslandState) => T): T;
export function useIslandStore<T>(selector?: (s: IslandState) => T): IslandState | T {
  const snapshot = useSyncExternalStore(islandStore.subscribe, islandStore.getState);
  return selector ? selector(snapshot) : snapshot;
}
