import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw, Search, ShieldAlert, Skull, Star } from "lucide-react";
import { getActivePorts, killProcess, openLocalhostUrl, type PortInfo } from "../lib/tauri";
import { islandStore } from "../store/useIslandStore";

const PINNED_PORTS_KEY = "devisland.pinnedPorts";

function loadPinnedPorts(): number[] {
  try {
    const raw = localStorage.getItem(PINNED_PORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((p): p is number => typeof p === "number" && Number.isFinite(p))
      : [];
  } catch {
    return [];
  }
}

export function PortKillerTool(): React.JSX.Element {
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [pinnedPorts, setPinnedPorts] = useState<number[]>(loadPinnedPorts);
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

  useEffect(() => {
    try {
      localStorage.setItem(PINNED_PORTS_KEY, JSON.stringify(pinnedPorts));
    } catch {
      // Ignore storage quota issues
    }
  }, [pinnedPorts]);

  const togglePinPort = (port: number) => {
    setPinnedPorts((prev) =>
      prev.includes(port) ? prev.filter((p) => p !== port) : [...prev, port],
    );
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = q
      ? ports.filter(
          (item) =>
            String(item.port).includes(q) ||
            String(item.pid).includes(q) ||
            item.processName.toLowerCase().includes(q) ||
            (item.context ?? "").toLowerCase().includes(q),
        )
      : ports;

    const pinnedSet = new Set(pinnedPorts);
    return [...matching].sort((a, b) => {
      const aPinned = pinnedSet.has(a.port);
      const bPinned = pinnedSet.has(b.port);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      return a.port - b.port || a.pid - b.pid;
    });
  }, [ports, query, pinnedPorts]);

  const handleOpenBrowser = async (port: number) => {
    setError("");
    try {
      await openLocalhostUrl(port);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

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

  const pinnedSet = new Set(pinnedPorts);

  return (
    <div className="h-full flex flex-col gap-2 text-xs text-zinc-200">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by port, process, context, or PID..."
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
          filtered.map((item) => {
            const isPinned = pinnedSet.has(item.port);
            return (
              <div
                key={`${item.port}-${item.pid}`}
                className={[
                  "px-2.5 py-2 flex items-center justify-between gap-2 transition-colors",
                  isPinned ? "bg-amber-500/[0.04] hover:bg-amber-500/[0.08]" : "hover:bg-white/[0.04]",
                ].join(" ")}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => togglePinPort(item.port)}
                    className={[
                      "p-1 rounded-md transition-colors shrink-0",
                      isPinned
                        ? "text-amber-300 hover:bg-amber-500/15"
                        : "text-zinc-600 hover:text-zinc-300 hover:bg-white/10",
                    ].join(" ")}
                    title={isPinned ? "Unpin port" : "Pin favorite port"}
                  >
                    <Star className={["w-3 h-3", isPinned ? "fill-amber-300" : ""].join(" ")} />
                  </button>

                  <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/25 font-mono text-[11px] font-semibold text-sky-300 shrink-0">
                    :{item.port}
                  </span>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium text-zinc-100 truncate">
                        {item.processName}
                      </span>
                      {item.context && (
                        <span
                          className="text-[10px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-400/20 px-1.5 rounded truncate max-w-[145px]"
                          title={item.context}
                        >
                          {item.context}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      PID {item.pid} • {item.protocol}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleOpenBrowser(item.port)}
                    className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-sky-500/20 border border-white/10 hover:border-sky-400/30 text-zinc-300 hover:text-sky-200 transition-colors"
                    title={`Open http://localhost:${item.port}`}
                  >
                    <ExternalLink className="w-3 h-3" />
                  </button>

                  <button
                    type="button"
                    disabled={killingPid === item.pid}
                    onClick={() => void handleKill(item)}
                    className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/25 text-rose-200 text-[11px] font-medium flex items-center gap-1 disabled:opacity-50 transition-colors"
                    title={`Terminate ${item.processName} (PID ${item.pid})`}
                  >
                    <Skull className="w-3 h-3" />
                    {killingPid === item.pid ? "..." : "Kill"}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
