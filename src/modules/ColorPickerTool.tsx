import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Pipette, Timer } from "lucide-react";
import { pickScreenColor, setClipboardText, type ColorResult } from "../lib/tauri";

const COLOR_HISTORY_KEY = "devisland.colorHistory";
const MAX_HISTORY = 10;

export function ColorPickerTool(): React.JSX.Element {
  const [current, setCurrent] = useState<ColorResult>({
    hex: "#1E293B",
    rgb: "rgb(30, 41, 59)",
    hsl: "hsl(217, 33%, 17%)",
  });
  const [history, setHistory] = useState<ColorResult[]>(() => {
    try {
      const raw = localStorage.getItem(COLOR_HISTORY_KEY);
      return raw ? (JSON.parse(raw) as ColorResult[]) : [];
    } catch {
      return [];
    }
  });
  const [countdown, setCountdown] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [error, setError] = useState<string>("");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(COLOR_HISTORY_KEY, JSON.stringify(history));
    } catch {
      // Ignore storage errors
    }
  }, [history]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  const recordSample = (sample: ColorResult) => {
    setCurrent(sample);
    setHistory((prev) => {
      const filtered = prev.filter((item) => item.hex !== sample.hex);
      return [sample, ...filtered].slice(0, MAX_HISTORY);
    });
  };

  const sampleNow = async () => {
    setError("");
    try {
      const result = await pickScreenColor();
      recordSample(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const startDelayedPick = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
    }
    setError("");
    let remainingMs = 2000;
    setCountdown(2.0);

    timerRef.current = window.setInterval(() => {
      remainingMs -= 100;
      if (remainingMs <= 0) {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setCountdown(null);
        void sampleNow();
      } else {
        setCountdown(Number((remainingMs / 1000).toFixed(1)));
      }
    }, 100);
  };

  const copyFormat = async (label: string, value: string) => {
    try {
      await setClipboardText(value);
      setCopiedKey(label);
      window.setTimeout(() => setCopiedKey(""), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to copy color");
    }
  };

  const formats: Array<{ label: string; value: string }> = [
    { label: "HEX", value: current.hex },
    { label: "RGB", value: current.rgb },
    { label: "HSL", value: current.hsl },
  ];

  return (
    <div className="h-full flex flex-col justify-between gap-2 text-xs text-zinc-200">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void sampleNow()}
            className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 text-sky-200 text-[11px] font-medium flex items-center gap-1.5"
          >
            <Pipette className="w-3.5 h-3.5" />
            Sample Cursor
          </button>
          <button
            type="button"
            disabled={countdown !== null}
            onClick={startDelayedPick}
            className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/12 disabled:opacity-60 text-[11px] font-medium flex items-center gap-1.5 text-zinc-200"
            title="Move your cursor over any screen pixel during the 2s countdown"
          >
            <Timer className="w-3.5 h-3.5 text-amber-300" />
            {countdown !== null ? `Picking in ${countdown.toFixed(1)}s...` : "Pick in 2s"}
          </button>
        </div>

        <span className="text-[10px] text-zinc-500">Samples pixel under cursor</span>
      </div>

      {error && (
        <div className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[11px] truncate">
          {error}
        </div>
      )}

      <div className="flex-1 min-h-0 flex items-center gap-3 p-2.5 rounded-xl bg-black/30 border border-white/10">
        <div
          className="w-24 h-full min-h-[92px] rounded-xl border border-white/15 shadow-inner shrink-0"
          style={{ backgroundColor: current.hex }}
          title={current.hex}
        />

        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          {formats.map(({ label, value }) => (
            <button
              key={label}
              type="button"
              onClick={() => void copyFormat(label, value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/10 border border-white/10 flex items-center justify-between gap-2 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[10px] font-semibold text-zinc-400 w-7 text-left">
                  {label}
                </span>
                <span className="font-mono text-[11px] text-zinc-100 truncate">{value}</span>
              </div>
              {copiedKey === label ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-zinc-500 shrink-0">Recent</span>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {history.length === 0 ? (
            <span className="text-[10px] text-zinc-600">No sampled colors yet</span>
          ) : (
            history.map((item) => (
              <button
                key={item.hex}
                type="button"
                onClick={() => setCurrent(item)}
                style={{ backgroundColor: item.hex }}
                className={[
                  "w-5 h-5 rounded-md border transition-transform hover:scale-110 shrink-0",
                  current.hex === item.hex ? "border-white ring-1 ring-white/40" : "border-white/20",
                ].join(" ")}
                title={`${item.hex} • ${item.rgb}`}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
