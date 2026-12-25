import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Braces,
  Coffee,
  FileText,
  Globe,
  Image as ImageIcon,
  Network,
  Pipette,
  Settings,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  emitPillBounds,
  focusIsland,
  hideIsland,
  onCursorHover,
  readDroppedTextFile,
  setClickThrough,
  setKeepAwake,
} from "../lib/tauri";
import {
  islandStore,
  useIslandStore,
  type ActiveTool,
  type IslandMode,
} from "../store/useIslandStore";

interface IslandShellProps {
  renderAlert?: () => React.ReactNode;
  renderTool: (tool: ActiveTool) => React.ReactNode;
}

const MODE_DIMENSIONS: Record<IslandMode, { width: number; height: number; radius: string }> = {
  dormant: { width: 160, height: 32, radius: "16px" },
  alert: { width: 260, height: 40, radius: "20px" },
  dock: { width: 440, height: 52, radius: "22px" },
  expanded: { width: 520, height: 350, radius: "22px" },
};

const TOOL_ITEMS: Array<{ id: ActiveTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "clipboard", label: "Clipboard", icon: Braces },
  { id: "ports", label: "Ports", icon: Network },
  { id: "scratchpad", label: "Notes", icon: FileText },
  { id: "color", label: "Picker", icon: Pipette },
  { id: "stats", label: "Stats", icon: Activity },
  { id: "media", label: "Media", icon: ImageIcon },
  { id: "hosts", label: "Hosts", icon: Globe },
  { id: "settings", label: "Settings", icon: Settings },
];

function formatCompactSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec}B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)}K/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)}M/s`;
}

export function IslandShell({ renderAlert, renderTool }: IslandShellProps): React.JSX.Element {
  const {
    mode,
    activeTool,
    isFullscreen,
    activePortCount,
    telemetry,
    showTelemetryTicker,
    keepAwake,
  } = useIslandStore();
  const [isDragOver, setIsDragOver] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);
  const isHoveredRef = useRef(false);
  const blurReadyRef = useRef(false);

  const baseDims = MODE_DIMENSIONS[mode];
  const showDormantTicker = mode === "dormant" && showTelemetryTicker && telemetry !== null;
  const dims = showDormantTicker ? { ...baseDims, width: 216 } : baseDims;

  const handleCollapse = useCallback(async () => {
    islandStore.collapse();
    try {
      await setClickThrough(!isHoveredRef.current);
      await hideIsland();
    } catch {
      // Non-Tauri preview fallback
    }
  }, []);

  // Sync visible pill dimensions to Win32 cursor hit-tester whenever mode changes
  useEffect(() => {
    void emitPillBounds(dims.width, dims.height).catch(() => {});
  }, [dims.width, dims.height]);

  const routeDroppedPath = useCallback(async (filePath: string) => {
    const lower = filePath.toLowerCase();
    const filename = filePath.split(/[/\\]/).pop() ?? filePath;

    if (lower.endsWith(".json")) {
      const text = await readDroppedTextFile(filePath);
      islandStore.openDroppedPayload({ kind: "json", text, filename });
      return;
    }

    if (lower.endsWith(".svg")) {
      const text = await readDroppedTextFile(filePath);
      islandStore.openDroppedMedia({ kind: "svg", text, filename });
      return;
    }

    if (/\.(png|jpe?g|webp|avif)$/i.test(lower)) {
      islandStore.openDroppedMedia({ kind: "image", path: filePath });
    }
  }, []);

  // Native Tauri v2 file drag-and-drop (provides real filesystem paths for image conversion)
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    try {
      void getCurrentWindow()
        .onDragDropEvent((event) => {
          if (!active) return;
          if (event.payload.type === "enter" || event.payload.type === "over") {
            setIsDragOver(true);
            void setClickThrough(false).catch(() => {});
          } else if (event.payload.type === "leave") {
            setIsDragOver(false);
          } else if (event.payload.type === "drop") {
            setIsDragOver(false);
            const firstPath = event.payload.paths?.[0];
            if (firstPath) {
              void routeDroppedPath(firstPath).catch(() => {});
            }
          }
        })
        .then((fn) => {
          if (active) {
            unlisten = fn;
          } else {
            fn();
          }
        })
        .catch(() => {});
    } catch {
      // Ignore outside Tauri runtime
    }

    return () => {
      active = false;
      unlisten?.();
    };
  }, [routeDroppedPath]);

  // Listen to Win32 cursor hit-tester so hover works even while WS_EX_TRANSPARENT is active
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    void onCursorHover((inside) => {
      if (!active) return;
      isHoveredRef.current = inside;

      if (inside) {
        if (hoverTimerRef.current !== null) {
          window.clearTimeout(hoverTimerRef.current);
          hoverTimerRef.current = null;
        }
        if (islandStore.getState().mode === "dormant") {
          islandStore.setMode("dock");
        }
      } else if (islandStore.getState().mode === "dock") {
        hoverTimerRef.current = window.setTimeout(() => {
          if (!isHoveredRef.current && islandStore.getState().mode === "dock") {
            islandStore.setMode("dormant");
          }
        }, 150);
      }
    })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // Ensure initial click-through state when dormant and cursor isn't hovering
  useEffect(() => {
    if (mode === "dormant" && !isHoveredRef.current) {
      void setClickThrough(true).catch(() => {});
    }
  }, [mode]);

  // Focus window when entering expanded mode so Escape & text inputs work immediately
  useEffect(() => {
    if (mode !== "expanded") {
      blurReadyRef.current = false;
      return;
    }

    blurReadyRef.current = false;
    const readyTimer = window.setTimeout(() => {
      blurReadyRef.current = true;
    }, 180);

    try {
      void focusIsland()
        .then(() => getCurrentWindow().setFocus())
        .catch(() => {});
    } catch {
      // Ignore outside Tauri runtime
    }

    return () => {
      window.clearTimeout(readyTimer);
    };
  }, [mode]);

  // Collapse on Escape or window blur when expanded
  useEffect(() => {
    if (mode !== "expanded") return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (islandStore.getState().isPickingColor) return;
        event.preventDefault();
        void handleCollapse();
      }
    };

    const onBlur = () => {
      if (
        !blurReadyRef.current ||
        isHoveredRef.current ||
        islandStore.getState().isPickingColor
      ) {
        return;
      }
      void handleCollapse();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [mode, handleCollapse]);

  const handleMouseEnter = () => {
    isHoveredRef.current = true;
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }

    void setClickThrough(false).catch(() => {});

    if (mode === "dormant") {
      islandStore.setMode("dock");
    }
  };

  const handleMouseLeave = () => {
    isHoveredRef.current = false;
    void setClickThrough(true).catch(() => {});

    if (mode === "dock") {
      hoverTimerRef.current = window.setTimeout(() => {
        if (!isHoveredRef.current && islandStore.getState().mode === "dock") {
          islandStore.setMode("dormant");
        }
      }, 150);
    }
  };

  const handleSelectTool = (tool: ActiveTool) => {
    void setClickThrough(false).catch(() => {});
    islandStore.openTool(tool);
  };

  const handleToggleKeepAwake = async () => {
    const next = !keepAwake;
    try {
      const result = await setKeepAwake(next);
      islandStore.setKeepAwakeState(result);
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!isDragOver) {
      setIsDragOver(true);
      void setClickThrough(false).catch(() => {});
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setIsDragOver(false);
  };

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);

    const file = event.dataTransfer.files?.[0];
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (lower.endsWith(".json") || file.type === "application/json") {
      const text = await file.text();
      islandStore.openDroppedPayload({ kind: "json", text, filename: file.name });
      return;
    }

    if (lower.endsWith(".svg") || file.type === "image/svg+xml") {
      const text = await file.text();
      islandStore.openDroppedMedia({ kind: "svg", text, filename: file.name });
      return;
    }

    if (
      file.type.startsWith("image/") ||
      /\.(png|jpe?g|webp|gif|bmp|ico)$/i.test(lower)
    ) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Failed to read dropped image"));
        reader.readAsDataURL(file);
      });
      if (dataUrl) {
        islandStore.openDroppedPayload({ kind: "base64", text: dataUrl, filename: file.name });
      }
    }
  };

  if (isFullscreen) {
    return <div className="w-full h-full pointer-events-none opacity-0" aria-hidden="true" />;
  }

  return (
    <div className="w-full h-full flex justify-center items-start pt-1.5 pointer-events-none">
      <div
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onDragEnter={handleDragOver}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(e) => void handleDrop(e)}
        style={{
          width: `${dims.width}px`,
          height: `${dims.height}px`,
          borderRadius: dims.radius,
        }}
        className={[
          "pointer-events-auto relative overflow-hidden",
          "bg-zinc-950/95 text-zinc-100 border",
          isDragOver ? "border-sky-400/70 ring-2 ring-sky-400/30" : "border-white/12",
          "shadow-[0_10px_32px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)]",
          "backdrop-blur-xl transition-all duration-300 ease-island",
        ].join(" ")}
      >
        {isDragOver && mode !== "expanded" && (
          <div className="absolute inset-0 z-20 bg-zinc-950/95 flex items-center justify-center gap-1.5 text-[11px] font-medium text-sky-300">
            <Upload className="w-3.5 h-3.5" />
            <span>Drop JSON, SVG, or Image</span>
          </div>
        )}
        {mode === "dormant" && (
          <button
            type="button"
            onClick={() => islandStore.setMode("dock")}
            className="w-full h-full px-3 flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-300 hover:text-white transition-colors"
            title="Hover for tools or press Alt + Space"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)] shrink-0" />
              {showDormantTicker && telemetry ? (
                <span className="font-mono text-[10px] text-zinc-200 truncate">
                  ↓ {formatCompactSpeed(telemetry.rxBytesPerSec)} • GPU{" "}
                  {telemetry.gpuUtilization !== null
                    ? `${telemetry.gpuUtilization.toFixed(0)}%`
                    : "—"}
                </span>
              ) : (
                <span className="tracking-tight text-zinc-100 font-semibold">DevIsland</span>
              )}
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              {keepAwake && (
                <span
                  className="text-amber-300 flex items-center"
                  title="Keep-Awake active"
                >
                  <Coffee className="w-3 h-3" />
                </span>
              )}
              <span className="text-[10px] font-mono text-zinc-400">
                {activePortCount !== null ? `${activePortCount}p` : "Alt+Space"}
              </span>
            </span>
          </button>
        )}

        {mode === "alert" && (
          <div className="w-full h-full flex items-center px-2.5">
            {renderAlert ? renderAlert() : null}
          </div>
        )}

        {mode === "dock" && (
          <div className="w-full h-full px-2.5 flex items-center justify-between gap-1">
            {TOOL_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectTool(id)}
                className="group flex-1 h-9 rounded-xl flex items-center justify-center gap-1 text-zinc-300 hover:text-white hover:bg-white/10 active:scale-95 transition-all"
                title={label}
              >
                <Icon className="w-4 h-4 text-sky-400 group-hover:text-sky-300 transition-colors shrink-0" />
              </button>
            ))}

            <div className="w-px h-5 bg-white/10 mx-0.5 shrink-0" />

            <button
              type="button"
              onClick={() => void handleToggleKeepAwake()}
              className={[
                "w-9 h-9 rounded-xl flex items-center justify-center active:scale-95 transition-all shrink-0",
                keepAwake
                  ? "bg-amber-500/25 text-amber-300 border border-amber-400/35 shadow-[0_0_12px_rgba(245,158,11,0.25)]"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-white/10",
              ].join(" ")}
              title={keepAwake ? "Keep-Awake: ON (click to disable)" : "Keep-Awake: OFF"}
            >
              <Coffee className="w-4 h-4" />
            </button>
          </div>
        )}

        {mode === "expanded" && (
          <div className="w-full h-full flex flex-col">
            <header className="h-10 shrink-0 px-2.5 border-b border-white/10 flex items-center justify-between gap-1.5 bg-white/[0.02]">
              <div className="flex items-center gap-0.5 min-w-0">
                <Terminal className="w-3.5 h-3.5 text-emerald-400 mr-1 shrink-0" />
                {TOOL_ITEMS.map(({ id, label, icon: Icon }) => {
                  const active = activeTool === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectTool(id)}
                      className={[
                        "px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-all shrink-0",
                        active
                          ? "bg-white/15 text-white shadow-inner"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5",
                      ].join(" ")}
                      title={label}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {active && <span>{label}</span>}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => void handleCollapse()}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
                title="Collapse (Esc)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </header>

            <main className="flex-1 min-h-0 overflow-hidden p-3">
              {renderTool(activeTool)}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
