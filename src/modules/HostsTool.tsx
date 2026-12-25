import React, { useCallback, useEffect, useState } from "react";
import { Globe, Plus, RefreshCw, Save, ShieldCheck, Trash2 } from "lucide-react";
import { getHostsEntries, saveHostsEntries, type HostsEntry } from "../lib/tauri";

export function HostsTool(): React.JSX.Element {
  const [entries, setEntries] = useState<HostsEntry[]>([]);
  const [newIp, setNewIp] = useState<string>("127.0.0.1");
  const [newHost, setNewHost] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [dirty, setDirty] = useState<boolean>(false);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string>("");

  const loadEntries = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await getHostsEntries();
      setEntries(list);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  const handleAdd = (event: React.FormEvent) => {
    event.preventDefault();
    const ip = newIp.trim();
    const hostname = newHost.trim();
    if (!ip || !hostname) return;

    setError("");
    setStatus("");
    setEntries((prev) => [
      ...prev,
      {
        id: `host-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ip,
        hostname,
        enabled: true,
      },
    ]);
    setNewHost("");
    setDirty(true);
  };

  const toggleEntry = (id: string) => {
    setStatus("");
    setEntries((prev) =>
      prev.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item)),
    );
    setDirty(true);
  };

  const removeEntry = (id: string) => {
    setStatus("");
    setEntries((prev) => prev.filter((item) => item.id !== id));
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await saveHostsEntries(entries);
      setDirty(false);
      setStatus("Saved hosts (hosts.bak backup created)");
      await loadEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full flex flex-col gap-2 text-xs text-zinc-200">
      <form onSubmit={handleAdd} className="flex items-center gap-1.5">
        <input
          type="text"
          value={newIp}
          onChange={(e) => setNewIp(e.target.value)}
          placeholder="127.0.0.1"
          className="w-28 rounded-lg bg-black/40 border border-white/10 px-2 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-sky-400/50"
        />
        <input
          type="text"
          value={newHost}
          onChange={(e) => setNewHost(e.target.value)}
          placeholder="api.local"
          className="flex-1 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-sky-400/50"
        />
        <button
          type="submit"
          className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium flex items-center gap-1 text-white shrink-0"
        >
          <Plus className="w-3 h-3" />
          Add
        </button>
        <button
          type="button"
          onClick={() => void loadEntries()}
          disabled={loading}
          className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/12 text-zinc-300 shrink-0"
          title="Reload # dev-island entries"
        >
          <RefreshCw className={["w-3.5 h-3.5", loading ? "animate-spin" : ""].join(" ")} />
        </button>
      </form>

      <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
        {loading && entries.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-[11px]">
            Reading hosts entries...
          </div>
        ) : entries.length === 0 ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-[11px] px-4 text-center">
            No # dev-island hosts entries yet. Add one above (system entries remain untouched).
          </div>
        ) : (
          entries.map((item) => (
            <div
              key={item.id}
              className="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.04] transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => toggleEntry(item.id)}
                  className={[
                    "w-8 h-4 rounded-full p-0.5 transition-colors shrink-0 flex items-center",
                    item.enabled ? "bg-emerald-500/80 justify-end" : "bg-zinc-700 justify-start",
                  ].join(" ")}
                  title={item.enabled ? "Disable entry" : "Enable entry"}
                >
                  <span className="w-3 h-3 rounded-full bg-white shadow" />
                </button>
                <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span
                  className={[
                    "font-mono text-[11px] truncate",
                    item.enabled ? "text-zinc-100" : "text-zinc-500 line-through",
                  ].join(" ")}
                >
                  {item.ip} → {item.hostname}
                </span>
              </div>

              <button
                type="button"
                onClick={() => removeEntry(item.id)}
                className="p-1 rounded-md text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15 transition-colors shrink-0"
                title="Remove entry"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 text-[10px] truncate">
          {error ? (
            <span className="text-rose-400">{error}</span>
          ) : status ? (
            <span className="text-emerald-400 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 shrink-0" />
              {status}
            </span>
          ) : (
            <span className="text-zinc-500">
              Manages only # dev-island lines • Creates hosts.bak on Save
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className={[
            "px-3 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 shrink-0 transition-colors",
            dirty
              ? "bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/35 text-emerald-200"
              : "bg-white/10 hover:bg-white/20 text-zinc-200",
          ].join(" ")}
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? "Saving..." : "Save (UAC)"}
        </button>
      </div>
    </div>
  );
}
