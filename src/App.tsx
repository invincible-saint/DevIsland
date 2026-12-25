import React, { useEffect, useState } from "react";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import { listen } from "@tauri-apps/api/event";
import { AlertChip } from "./components/AlertChip";
import { IslandShell } from "./components/IslandShell";
import {
  focusIsland,
  getActivePorts,
  hideIsland,
  onClipboardChanged,
  onClipboardDetected,
  onFullscreenChanged,
  onTelemetryUpdate,
  onToggleHotkey,
  setClickThrough,
} from "./lib/tauri";
import { ClipboardTool } from "./modules/ClipboardTool";
import { ColorPickerTool } from "./modules/ColorPickerTool";
import { HostsTool } from "./modules/HostsTool";
import { MediaConverterTool } from "./modules/MediaConverterTool";
import { PortKillerTool } from "./modules/PortKillerTool";
import { ScratchpadTool } from "./modules/ScratchpadTool";
import { SystemStatsTool } from "./modules/SystemStatsTool";
import { islandStore, useIslandStore, type ActiveTool } from "./store/useIslandStore";

function SettingsPanel(): React.JSX.Element {
  const [autostart, setAutostart] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>("");

  useEffect(() => {
    void isEnabled()
      .then(setAutostart)
      .catch(() => {});
  }, []);

  const handleToggleAutostart = async () => {
    try {
      if (autostart) {
        await disable();
        setAutostart(false);
        setStatusMsg("Launch at startup disabled");
      } else {
        await enable();
        setAutostart(true);
        setStatusMsg("Launch at startup enabled");
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="h-full flex flex-col justify-between text-xs text-zinc-200">
      <div className="space-y-3">
        <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-between">
          <div>
            <div className="font-medium text-white">Launch at Windows Startup</div>
            <div className="text-[11px] text-zinc-400">
              Start DevIsland silently in the system tray when you sign in.
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleToggleAutostart()}
            className={[
              "px-3 py-1.5 rounded-lg font-medium transition-colors",
              autostart
                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/30"
                : "bg-white/10 text-zinc-300 hover:bg-white/15",
            ].join(" ")}
          >
            {autostart ? "Enabled" : "Disabled"}
          </button>
        </div>

        <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5">
          <div className="font-medium text-white">Shortcuts & Behavior</div>
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Toggle Expanded Workspace</span>
            <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-zinc-200 font-mono">
              Alt + Space
            </kbd>
          </div>
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Collapse Island</span>
            <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-zinc-200 font-mono">
              Esc
            </kbd>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] text-zinc-500">
        <span>{statusMsg || "DevIsland v0.1.0 • Tauri v2 + Win32"}</span>
        <span>Idle target &lt; 60 MB</span>
      </div>
    </div>
  );
}

export default function App(): React.JSX.Element {
  const clipboardAlert = useIslandStore((s) => s.clipboardAlert);

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    const setupListeners = async () => {
      try {
        const uHotkey = await onToggleHotkey(() => {
          const prevMode = islandStore.getState().mode;
          if (prevMode === "expanded") {
            islandStore.collapse();
            void setClickThrough(true).catch(() => {});
            void hideIsland().catch(() => {});
          } else {
            void focusIsland().catch(() => {});
            islandStore.toggleExpanded();
          }
        });
        if (active) unlisteners.push(uHotkey);

        const uClip = await onClipboardDetected((payload) => {
          islandStore.showAlert(payload);
        });
        if (active) unlisteners.push(uClip);

        const uClipChanged = await onClipboardChanged((payload) => {
          islandStore.addClipboardHistory(payload);
        });
        if (active) unlisteners.push(uClipChanged);

        const uFs = await onFullscreenChanged(({ isFullscreen }) => {
          islandStore.setFullscreen(isFullscreen);
        });
        if (active) unlisteners.push(uFs);

        const uTelemetry = await onTelemetryUpdate((payload) => {
          islandStore.setTelemetry(payload);
        });
        if (active) unlisteners.push(uTelemetry);

        const uSettings = await listen("island://open-settings", () => {
          void setClickThrough(false).catch(() => {});
          islandStore.openTool("settings");
        });
        if (active) unlisteners.push(uSettings);
      } catch {
        // Ignore when running outside Tauri runtime (e.g., vite browser preview)
      }
    };

    void setupListeners();

    // Lightweight periodic port count check for dormant indicator
    const refreshPortCount = () => {
      void getActivePorts()
        .then((ports) => {
          if (active) islandStore.setActivePortCount(ports.length);
        })
        .catch(() => {});
    };
    refreshPortCount();
    const intervalId = window.setInterval(refreshPortCount, 15000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, []);

  const renderTool = (tool: ActiveTool): React.JSX.Element => {
    switch (tool) {
      case "clipboard":
        return <ClipboardTool />;
      case "ports":
        return <PortKillerTool />;
      case "scratchpad":
        return <ScratchpadTool />;
      case "color":
        return <ColorPickerTool />;
      case "stats":
        return <SystemStatsTool />;
      case "media":
        return <MediaConverterTool />;
      case "hosts":
        return <HostsTool />;
      case "settings":
        return <SettingsPanel />;
    }
  };

  const renderAlert = (): React.JSX.Element | null => {
    if (!clipboardAlert) return null;
    return (
      <AlertChip
        alert={clipboardAlert}
        onAction={() => islandStore.openTool("clipboard")}
        onDismiss={() => islandStore.dismissAlert()}
      />
    );
  };

  return <IslandShell renderAlert={renderAlert} renderTool={renderTool} />;
}
