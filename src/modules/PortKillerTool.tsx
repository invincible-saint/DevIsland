import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Search, ShieldAlert, Skull } from "lucide-react";
import { getActivePorts, killProcess, type PortInfo } from "../lib/tauri";
import { islandStore } from "../store/useIslandStore";

export function PortKillerTool(): React.JSX.Element {
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [query, setQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const [error, setError] = useState<string>("");

  const refreshPorts = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await getActivePorts();
      setPorts(list);
      islandStore.setActivePortCount(list.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshPorts();
  }, [refreshPorts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ports;
    return ports.filter(
      (item) =>
        String(item.port).includes(q) ||
        String(item.pid).includes(q) ||
        item.processName.toLowerCase().includes(q),
    );
  }, [ports, query]);

  const handleKill = async (item: PortInfo) => {
    setKillingPid(item.pid);
    setError("");
    try {
      await killProcess(item.pid);
      await refreshPorts();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setKillingPid(null);
    }
  };

  return (
    <div className="h-full flex flex-col gap-2 text-xs text-zinc-200">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by port, process, or PID..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50"
          />
        </div>
        <button
          type="button"
          onClick={() => void refreshPorts()}
          disabled={loading}
          className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/12 disabled:opacity-50 text-[11px] flex items-center gap-1 text-zinc-300"
          title="Rescan listening TCP ports"
        >
          <RefreshCw className={["w-3 h-3", loading ? "animate-spin" : ""].join(" ")} />
          Scan
        </button>
      </div>

      {error && (
        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[11px] flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-rose-300" />
          <span className="truncate" title={error}>
            {error}
          </span>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
        {loading && ports.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-[11px]">
            Scanning localhost TCP ports...
          </div>
        ) : filtered.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-[11px]">
            {ports.length === 0
              ? "No listening localhost TCP ports found."
              : "No matching ports found."}
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={`${item.port}-${item.pid}`}
              className="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.04] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/25 font-mono text-[11px] font-semibold text-sky-300 shrink-0">
                  :{item.port}
                </span>
                <div className="min-w-0">
                  <div className="font-medium text-zinc-100 truncate">{item.processName}</div>
                  <div className="text-[10px] font-mono text-zinc-500">
                    PID {item.pid} • {item.protocol}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={killingPid === item.pid}
                onClick={() => void handleKill(item)}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/25 text-rose-200 text-[11px] font-medium flex items-center gap-1 disabled:opacity-50 transition-colors"
                title={`Terminate ${item.processName} (PID ${item.pid})`}
              >
                <Skull className="w-3 h-3" />
                {killingPid === item.pid ? "Killing..." : "Kill"}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
