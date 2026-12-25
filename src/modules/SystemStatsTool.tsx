import React from "react";
import { Activity, ArrowDown, ArrowUp, Cpu, Wifi } from "lucide-react";
import { islandStore, useIslandStore } from "../store/useIslandStore";

export function formatBytesPerSec(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatGb(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SystemStatsTool(): React.JSX.Element {
  const telemetry = useIslandStore((s) => s.telemetry);
  const showTicker = useIslandStore((s) => s.showTelemetryTicker);

  const vramPct =
    telemetry && telemetry.vramTotalBytes > 0
      ? Math.min(100, (telemetry.vramUsedBytes / telemetry.vramTotalBytes) * 100)
      : 0;
  const gpuPct = telemetry?.gpuUtilization ?? 0;

  return (
    <div className="h-full flex flex-col justify-between gap-2.5 text-xs text-zinc-200">
      <div className="grid grid-cols-3 gap-2">
        <div className="p-2.5 rounded-xl bg-black/35 border border-white/10">
          <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
            <span>Download</span>
            <ArrowDown className="w-3 h-3 text-emerald-400" />
          </div>
          <div className="font-mono text-sm font-semibold text-zinc-100">
            {telemetry ? formatBytesPerSec(telemetry.rxBytesPerSec) : "—"}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-black/35 border border-white/10">
          <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
            <span>Upload</span>
            <ArrowUp className="w-3 h-3 text-sky-400" />
          </div>
          <div className="font-mono text-sm font-semibold text-zinc-100">
            {telemetry ? formatBytesPerSec(telemetry.txBytesPerSec) : "—"}
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-black/35 border border-white/10">
          <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
            <span>Ping (1.1.1.1)</span>
            <Wifi className="w-3 h-3 text-amber-400" />
          </div>
          <div className="font-mono text-sm font-semibold text-zinc-100">
            {telemetry?.pingMs !== null && telemetry?.pingMs !== undefined
              ? `${telemetry.pingMs} ms`
              : "—"}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col justify-center gap-3 p-3 rounded-xl bg-black/35 border border-white/10">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Cpu className="w-3.5 h-3.5 text-violet-400 shrink-0" />
            <span className="font-medium text-zinc-100 truncate">
              {telemetry?.gpuName ?? "Detecting GPU adapter..."}
            </span>
          </div>
          <span className="text-[10px] text-zinc-500 shrink-0">DXGI + PDH</span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400 flex items-center gap-1">
              <Activity className="w-3 h-3 text-emerald-400" />
              GPU 3D Utilization
            </span>
            <span className="font-mono text-zinc-100">
              {telemetry?.gpuUtilization !== null && telemetry?.gpuUtilization !== undefined
                ? `${gpuPct.toFixed(0)}%`
                : "N/A"}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, gpuPct))}%` }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">VRAM Usage</span>
            <span className="font-mono text-zinc-100">
              {telemetry && telemetry.vramTotalBytes > 0
                ? `${formatGb(telemetry.vramUsedBytes)} / ${formatGb(telemetry.vramTotalBytes)}`
                : "N/A"}
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-400 to-fuchsia-400 transition-all duration-300"
              style={{ width: `${vramPct.toFixed(1)}%` }}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] text-zinc-400">
          Show compact telemetry ticker in Dormant pill
        </span>
        <button
          type="button"
          onClick={() => islandStore.setShowTelemetryTicker(!showTicker)}
          className={[
            "px-2.5 py-1 rounded-lg text-[10px] font-medium border transition-colors",
            showTicker
              ? "bg-emerald-500/20 border-emerald-400/30 text-emerald-300"
              : "bg-white/[0.06] border-white/10 text-zinc-400 hover:text-zinc-200",
          ].join(" ")}
        >
          {showTicker ? "Ticker On" : "Ticker Off"}
        </button>
      </div>
    </div>
  );
}
