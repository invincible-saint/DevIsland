import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Check, Contrast, Copy, Crosshair, Pipette, Timer } from "lucide-react";
import {
  focusIsland,
  onColorPreview,
  pickColorOnClick,
  pickScreenColor,
  setClipboardText,
  type ColorResult,
} from "../lib/tauri";
import { islandStore } from "../store/useIslandStore";

type PickerView = "picker" | "contrast";

const COLOR_HISTORY_KEY = "devisland.colorHistory";
const MAX_HISTORY = 10;

function parseHexRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return [r, g, b];
  }
  return null;
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function computeContrastRatio(fgHex: string, bgHex: string): number | null {
  const fg = parseHexRgb(fgHex);
  const bg = parseHexRgb(bgHex);
  if (!fg || !bg) return null;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function ColorPickerTool(): React.JSX.Element {
  const [view, setView] = useState<PickerView>("picker");
  const [current, setCurrent] = useState<ColorResult>({
    hex: "#1E293B",
    rgb: "rgb(30, 41, 59)",
    hsl: "hsl(217, 33%, 17%)",
    tailwind: "slate-800",
  });
  const [history, setHistory] = useState<ColorResult[]>(() => {
    try {
      const raw = localStorage.getItem(COLOR_HISTORY_KEY);
      return raw ? (JSON.parse(raw) as ColorResult[]) : [];
    } catch {
      return [];
    }
  });
  const [fgHex, setFgHex] = useState<string>("#F8FAFC");
  const [bgHex, setBgHex] = useState<string>("#1E293B");
  const [isPicking, setIsPicking] = useState<boolean>(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("");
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
      islandStore.setPickingColor(false);
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isPicking) return;
    let active = true;
    let unlisten: (() => void) | undefined;

    void onColorPreview((preview) => {
      if (active) setCurrent(preview);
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
  }, [isPicking]);

  const contrastRatio = useMemo(() => computeContrastRatio(fgHex, bgHex), [fgHex, bgHex]);

  const recordSample = (sample: ColorResult) => {
    setCurrent(sample);
    setHistory((prev) => {
      const filtered = prev.filter((item) => item.hex !== sample.hex);
      return [sample, ...filtered].slice(0, MAX_HISTORY);
    });
  };

  const handleClickPick = async () => {
    if (isPicking) return;
    const previous = current;
    setError("");
    setStatusMsg("Click any element on screen (Esc or Right-click to cancel)...");
    setIsPicking(true);
    islandStore.setPickingColor(true);

    try {
      const result = await pickColorOnClick();
      recordSample(result);
      setStatusMsg(`Picked ${result.hex} (${result.tailwind})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCurrent(previous);
      if (msg.toLowerCase().includes("cancelled")) {
        setStatusMsg("Color pick cancelled");
      } else {
        setStatusMsg("");
        setError(msg);
      }
    } finally {
      setIsPicking(false);
      islandStore.setPickingColor(false);
      void focusIsland().catch(() => {});
    }
  };

  const sampleNow = async () => {
    setError("");
    try {
      const result = await pickScreenColor();
      recordSample(result);
      setStatusMsg(`Sampled ${result.hex}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const startDelayedPick = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
    }
    setError("");
    setStatusMsg("");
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
    if (!value) return;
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
    { label: "TW", value: current.tailwind || "—" },
  ];

  return (
    <div className="h-full flex flex-col justify-between gap-2 text-xs text-zinc-200">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isPicking || countdown !== null}
            onClick={() => void handleClickPick()}
            className={[
              "px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 transition-colors",
              isPicking
                ? "bg-amber-500/25 border-amber-400/40 text-amber-200 animate-pulse"
                : "bg-sky-500/20 hover:bg-sky-500/30 border-sky-400/30 text-sky-200",
            ].join(" ")}
            title="Move cursor over any element on screen and click to pick its color"
          >
            <Crosshair className="w-3 h-3" />
            {isPicking ? "Click Element..." : "Pick Color"}
          </button>
          <button
            type="button"
            disabled={isPicking || countdown !== null}
            onClick={startDelayedPick}
            className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 disabled:opacity-60 text-[11px] font-medium flex items-center gap-1 text-zinc-200"
            title="Move your cursor over any screen pixel during the 2s countdown"
          >
            <Timer className="w-3 h-3 text-amber-300" />
            {countdown !== null ? `${countdown.toFixed(1)}s...` : "2s Pick"}
          </button>
        </div>

        <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/10">
          <button
            type="button"
            onClick={() => setView("picker")}
            className={[
              "px-2 py-0.5 rounded-md text-[10px] font-medium flex items-center gap-1 transition-colors",
              view === "picker" ? "bg-white/15 text-white" : "text-zinc-400 hover:text-zinc-200",
            ].join(" ")}
          >
            <Pipette className="w-3 h-3" />
            Picker
          </button>
          <button
            type="button"
            onClick={() => setView("contrast")}
            className={[
              "px-2 py-0.5 rounded-md text-[10px] font-medium flex items-center gap-1 transition-colors",
              view === "contrast" ? "bg-white/15 text-white" : "text-zinc-400 hover:text-zinc-200",
            ].join(" ")}
          >
            <Contrast className="w-3 h-3" />
            Contrast
          </button>
        </div>
      </div>

      {error ? (
        <div className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[10px] truncate">
          {error}
        </div>
      ) : statusMsg ? (
        <div className="px-2.5 py-0.5 rounded-lg bg-white/[0.04] border border-white/10 text-zinc-300 text-[10px] truncate">
          {statusMsg}
        </div>
      ) : null}

      {view === "picker" ? (
        <div className="flex-1 min-h-0 flex items-center gap-3 p-2 rounded-xl bg-black/30 border border-white/10">
          <div
            className="w-20 h-full min-h-[100px] rounded-xl border border-white/15 shadow-inner shrink-0"
            style={{ backgroundColor: current.hex }}
            title={current.hex}
          />

          <div className="flex-1 min-w-0 flex flex-col gap-1">
            {formats.map(({ label, value }) => (
              <button
                key={label}
                type="button"
                disabled={value === "—"}
                onClick={() => void copyFormat(label, value)}
                className="w-full px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/10 disabled:opacity-50 border border-white/10 flex items-center justify-between gap-2 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[10px] font-semibold text-zinc-400 w-6 text-left">
                    {label}
                  </span>
                  <span
                    className={[
                      "font-mono text-[11px] truncate",
                      label === "TW" ? "text-sky-300" : "text-zinc-100",
                    ].join(" ")}
                  >
                    {value}
                  </span>
                </div>
                {copiedKey === label ? (
                  <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="w-3 h-3 text-zinc-400 shrink-0" />
                )}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2 p-2.5 rounded-xl bg-black/30 border border-white/10">
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center gap-1.5 rounded-lg bg-black/40 border border-white/10 px-2 py-1">
              <input
                type="color"
                value={parseHexRgb(fgHex) ? fgHex : "#F8FAFC"}
                onChange={(e) => setFgHex(e.target.value.toUpperCase())}
                className="w-5 h-5 rounded bg-transparent border-0 cursor-pointer"
                title="Foreground color"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[9px] text-zinc-500">Foreground</div>
                <input
                  type="text"
                  value={fgHex}
                  onChange={(e) => setFgHex(e.target.value)}
                  className="w-full bg-transparent font-mono text-[11px] text-zinc-100 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setFgHex(current.hex)}
                className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9px] text-sky-300 shrink-0"
                title={`Use picked ${current.hex}`}
              >
                Use
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setFgHex(bgHex);
                setBgHex(fgHex);
              }}
              className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/15 border border-white/10 text-zinc-300"
              title="Swap foreground and background"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <div className="flex-1 flex items-center gap-1.5 rounded-lg bg-black/40 border border-white/10 px-2 py-1">
              <input
                type="color"
                value={parseHexRgb(bgHex) ? bgHex : "#1E293B"}
                onChange={(e) => setBgHex(e.target.value.toUpperCase())}
                className="w-5 h-5 rounded bg-transparent border-0 cursor-pointer"
                title="Background color"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[9px] text-zinc-500">Background</div>
                <input
                  type="text"
                  value={bgHex}
                  onChange={(e) => setBgHex(e.target.value)}
                  className="w-full bg-transparent font-mono text-[11px] text-zinc-100 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setBgHex(current.hex)}
                className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9px] text-sky-300 shrink-0"
                title={`Use picked ${current.hex}`}
              >
                Use
              </button>
            </div>
          </div>

          <div
            className="flex-1 rounded-xl border border-white/15 px-3 py-2 flex items-center justify-between gap-3"
            style={{
              backgroundColor: parseHexRgb(bgHex) ? bgHex : "#1E293B",
              color: parseHexRgb(fgHex) ? fgHex : "#F8FAFC",
            }}
          >
            <div>
              <div className="text-sm font-semibold leading-tight">Sample Heading</div>
              <div className="text-[11px] opacity-90">Readable body text at 11px / 14px</div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-mono text-base font-bold">
                {contrastRatio !== null ? `${contrastRatio.toFixed(2)}:1` : "—"}
              </div>
              <div className="text-[9px] opacity-80">WCAG Ratio</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[10px] font-medium">
            {[
              { label: "AA Normal (4.5)", pass: contrastRatio !== null && contrastRatio >= 4.5 },
              { label: "AA Large (3.0)", pass: contrastRatio !== null && contrastRatio >= 3.0 },
              { label: "AAA Normal (7.0)", pass: contrastRatio !== null && contrastRatio >= 7.0 },
            ].map((badge) => (
              <div
                key={badge.label}
                className={[
                  "px-2 py-1 rounded-lg border text-center",
                  badge.pass
                    ? "bg-emerald-500/15 border-emerald-400/30 text-emerald-300"
                    : "bg-rose-500/15 border-rose-400/30 text-rose-300",
                ].join(" ")}
              >
                {badge.pass ? "PASS" : "FAIL"} • {badge.label}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-zinc-500 shrink-0">
          {view === "contrast" ? "Click swatch for FG" : "Recent"}
        </span>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {history.length === 0 ? (
            <span className="text-[10px] text-zinc-600">No sampled colors yet</span>
          ) : (
            history.map((item) => (
              <button
                key={item.hex}
                type="button"
                onClick={() => {
                  setCurrent(item);
                  if (view === "contrast") setFgHex(item.hex);
                }}
                style={{ backgroundColor: item.hex }}
                className={[
                  "w-5 h-5 rounded-md border transition-transform hover:scale-110 shrink-0",
                  current.hex === item.hex ? "border-white ring-1 ring-white/40" : "border-white/20",
                ].join(" ")}
                title={`${item.hex}${item.tailwind ? ` • ${item.tailwind}` : ""}`}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
