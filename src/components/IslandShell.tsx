import React, { useCallback, useEffect, useRef } from "react";
import {
  Braces,
  FileText,
  Network,
  Pipette,
  Settings,
  Terminal,
  X,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { emitPillBounds, hideIsland, onCursorHover, setClickThrough } from "../lib/tauri";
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
  dock: { width: 360, height: 52, radius: "22px" },
  expanded: { width: 480, height: 320, radius: "22px" },
};

const TOOL_ITEMS: Array<{ id: ActiveTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "clipboard", label: "Clipboard", icon: Braces },
  { id: "ports", label: "Ports", icon: Network },
  { id: "scratchpad", label: "Notes / Regex", icon: FileText },
  { id: "color", label: "Picker", icon: Pipette },
  { id: "settings", label: "Settings", icon: Settings },
];

export function IslandShell({ renderAlert, renderTool }: IslandShellProps): React.JSX.Element {
  const { mode, activeTool, isFullscreen, activePortCount } = useIslandStore();
  const hoverTimerRef = useRef<number | null>(null);
  const isHoveredRef = useRef(false);
  const blurReadyRef = useRef(false);

  const dims = MODE_DIMENSIONS[mode];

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
      void getCurrentWindow().setFocus().catch(() => {});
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
        event.preventDefault();
        void handleCollapse();
      }
    };

    const onBlur = () => {
      if (!blurReadyRef.current || isHoveredRef.current) return;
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

  if (isFullscreen) {
    return <div className="w-full h-full pointer-events-none opacity-0" aria-hidden="true" />;
  }

  return (
    <div className="w-full h-full flex justify-center items-start pt-1.5 pointer-events-none">
      <div
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={{
          width: `${dims.width}px`,
          height: `${dims.height}px`,
          borderRadius: dims.radius,
        }}
        className={[
          "pointer-events-auto relative overflow-hidden",
          "bg-zinc-950/95 text-zinc-100 border border-white/12",
          "shadow-[0_10px_32px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)]",
          "backdrop-blur-xl transition-all duration-300 ease-island",
        ].join(" ")}
      >
        {mode === "dormant" && (
          <button
            type="button"
            onClick={() => islandStore.setMode("dock")}
            className="w-full h-full px-3 flex items-center justify-between text-[11px] font-medium text-zinc-300 hover:text-white transition-colors"
            title="Hover for tools or press Alt + Space"
          >
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]" />
              <span className="tracking-tight text-zinc-100 font-semibold">DevIsland</span>
            </span>
            <span className="text-[10px] font-mono text-zinc-400">
              {activePortCount !== null ? `${activePortCount}p` : "Alt+Space"}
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
                className="group flex-1 h-9 rounded-xl flex items-center justify-center gap-1.5 text-zinc-300 hover:text-white hover:bg-white/10 active:scale-95 transition-all"
                title={label}
              >
                <Icon className="w-4 h-4 text-sky-400 group-hover:text-sky-300 transition-colors shrink-0" />
                <span className="text-[11px] font-medium truncate">
                  {id === "scratchpad" ? "Notes" : label}
                </span>
              </button>
            ))}
          </div>
        )}

        {mode === "expanded" && (
          <div className="w-full h-full flex flex-col">
            <header className="h-10 shrink-0 px-3 border-b border-white/10 flex items-center justify-between gap-2 bg-white/[0.02]">
              <div className="flex items-center gap-1">
                <Terminal className="w-3.5 h-3.5 text-emerald-400 mr-1" />
                {TOOL_ITEMS.map(({ id, label, icon: Icon }) => {
                  const active = activeTool === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectTool(id)}
                      className={[
                        "px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-all",
                        active
                          ? "bg-white/15 text-white shadow-inner"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5",
                      ].join(" ")}
                      title={label}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{id === "scratchpad" ? "Notes" : label}</span>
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
