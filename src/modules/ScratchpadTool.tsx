import React, { useEffect, useMemo, useState } from "react";
import { Check, ClipboardPaste, Copy, Regex, StickyNote, Trash2 } from "lucide-react";
import { getClipboardText, setClipboardText } from "../lib/tauri";

type SubMode = "scratchpad" | "regex";
type RegexFlag = "g" | "i" | "m";

const SCRATCHPAD_STORAGE_KEY = "devisland.scratchpad";

interface HighlightSegment {
  text: string;
  matched: boolean;
}

function buildHighlightedSegments(
  source: string,
  pattern: string,
  flags: Record<RegexFlag, boolean>,
): { segments: HighlightSegment[]; matchCount: number; error: string } {
  if (!pattern) {
    return {
      segments: [{ text: source, matched: false }],
      matchCount: 0,
      error: "",
    };
  }

  const flagStr = (["g", "i", "m"] as RegexFlag[])
    .filter((flag) => flags[flag])
    .join("");

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, flagStr);
  } catch (err) {
    return {
      segments: [{ text: source, matched: false }],
      matchCount: 0,
      error: err instanceof Error ? err.message : "Invalid regular expression",
    };
  }

  if (!source) {
    return { segments: [], matchCount: 0, error: "" };
  }

  const segments: HighlightSegment[] = [];
  let matchCount = 0;

  if (!flags.g) {
    const m = regex.exec(source);
    if (!m) {
      return { segments: [{ text: source, matched: false }], matchCount: 0, error: "" };
    }
    const start = m.index;
    const end = start + m[0].length;
    if (start > 0) segments.push({ text: source.slice(0, start), matched: false });
    if (end > start) segments.push({ text: source.slice(start, end), matched: true });
    if (end < source.length) segments.push({ text: source.slice(end), matched: false });
    return { segments, matchCount: 1, error: "" };
  }

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    matchCount += 1;
    const start = match.index;
    const value = match[0];

    if (start > cursor) {
      segments.push({ text: source.slice(cursor, start), matched: false });
    }
    if (value.length > 0) {
      segments.push({ text: value, matched: true });
      cursor = start + value.length;
    } else {
      // Avoid infinite loop on zero-length matches
      if (regex.lastIndex >= source.length) break;
      regex.lastIndex += 1;
    }
  }

  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), matched: false });
  }

  return { segments, matchCount, error: "" };
}

export function ScratchpadTool(): React.JSX.Element {
  const [subMode, setSubMode] = useState<SubMode>("scratchpad");
  const [notes, setNotes] = useState<string>(() => {
    try {
      return localStorage.getItem(SCRATCHPAD_STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [copied, setCopied] = useState(false);

  const [pattern, setPattern] = useState<string>("\\b\\d{2,5}\\b");
  const [flags, setFlags] = useState<Record<RegexFlag, boolean>>({
    g: true,
    i: false,
    m: false,
  });
  const [testText, setTestText] = useState<string>(
    "Listening on 127.0.0.1:3000 and 0.0.0.0:5173",
  );

  useEffect(() => {
    try {
      localStorage.setItem(SCRATCHPAD_STORAGE_KEY, notes);
    } catch {
      // Ignore storage quota issues
    }
  }, [notes]);

  const regexEval = useMemo(
    () => buildHighlightedSegments(testText, pattern, flags),
    [testText, pattern, flags],
  );

  const handleCopyNotes = async () => {
    if (!notes) return;
    try {
      await setClipboardText(notes);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore clipboard write errors
    }
  };

  const handlePasteTestText = async () => {
    try {
      const text = await getClipboardText();
      if (text) setTestText(text);
    } catch {
      // Ignore clipboard read errors
    }
  };

  const toggleFlag = (flag: RegexFlag) => {
    setFlags((prev) => ({ ...prev, [flag]: !prev[flag] }));
  };

  const lineCount = notes ? notes.split(/\r?\n/).length : 0;

  return (
    <div className="h-full flex flex-col gap-2 text-xs text-zinc-200">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-white/[0.04] p-0.5 rounded-lg border border-white/10">
          <button
            type="button"
            onClick={() => setSubMode("scratchpad")}
            className={[
              "px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors",
              subMode === "scratchpad"
                ? "bg-white/15 text-white"
                : "text-zinc-400 hover:text-zinc-200",
            ].join(" ")}
          >
            <StickyNote className="w-3 h-3" />
            Scratchpad
          </button>
          <button
            type="button"
            onClick={() => setSubMode("regex")}
            className={[
              "px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors",
              subMode === "regex"
                ? "bg-white/15 text-white"
                : "text-zinc-400 hover:text-zinc-200",
            ].join(" ")}
          >
            <Regex className="w-3 h-3" />
            Regex Tester
          </button>
        </div>

        {subMode === "scratchpad" ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono text-zinc-500">
              {notes.length}ch • {lineCount}ln
            </span>
            <button
              type="button"
              onClick={() => void handleCopyNotes()}
              className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] flex items-center gap-1"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => setNotes("")}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-zinc-300 hover:text-rose-200 text-[11px] flex items-center gap-1"
              title="Clear scratchpad"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <span
              className={[
                "px-2 py-0.5 rounded-md text-[10px] font-mono border",
                regexEval.error
                  ? "bg-rose-500/15 border-rose-400/30 text-rose-300"
                  : regexEval.matchCount > 0
                    ? "bg-emerald-500/15 border-emerald-400/30 text-emerald-300"
                    : "bg-white/5 border-white/10 text-zinc-400",
              ].join(" ")}
            >
              {regexEval.error ? "Invalid" : `${regexEval.matchCount} match${regexEval.matchCount === 1 ? "" : "es"}`}
            </span>
            <button
              type="button"
              onClick={() => void handlePasteTestText()}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[11px] flex items-center gap-1 text-zinc-300"
              title="Load test string from clipboard"
            >
              <ClipboardPaste className="w-3 h-3" />
              Clipboard
            </button>
          </div>
        )}
      </div>

      {subMode === "scratchpad" ? (
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Jot down quick snippets, commands, or IDs (auto-saved locally)..."
          className="flex-1 min-h-0 w-full rounded-xl bg-black/40 border border-white/10 p-2.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50 resize-none"
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <div className="flex-1 flex items-center rounded-lg bg-black/40 border border-white/10 px-2 py-1 focus-within:border-sky-400/50">
              <span className="text-zinc-500 font-mono mr-1">/</span>
              <input
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="Regex pattern..."
                className="flex-1 bg-transparent font-mono text-[11px] text-amber-200 placeholder:text-zinc-600 focus:outline-none"
              />
              <span className="text-zinc-500 font-mono ml-1">/</span>
            </div>

            <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/10">
              {(["g", "i", "m"] as RegexFlag[]).map((flag) => (
                <button
                  key={flag}
                  type="button"
                  onClick={() => toggleFlag(flag)}
                  className={[
                    "w-6 h-6 rounded-md font-mono text-[11px] font-semibold transition-colors",
                    flags[flag]
                      ? "bg-sky-500/25 text-sky-300 border border-sky-400/30"
                      : "text-zinc-500 hover:text-zinc-200",
                  ].join(" ")}
                  title={`Toggle /${flag} flag`}
                >
                  {flag}
                </button>
              ))}
            </div>
          </div>

          {regexEval.error && (
            <div className="px-2 py-1 rounded-lg bg-rose-500/10 border border-rose-400/25 text-[10px] text-rose-300 truncate">
              {regexEval.error}
            </div>
          )}

          <div className="flex-1 min-h-0 grid grid-cols-2 gap-2">
            <textarea
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder="Sample text to test against..."
              className="h-full w-full rounded-xl bg-black/40 border border-white/10 p-2 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50 resize-none"
            />
            <div className="h-full w-full rounded-xl bg-black/30 border border-white/10 p-2 font-mono text-[11px] text-zinc-300 overflow-auto whitespace-pre-wrap break-words">
              {regexEval.segments.length === 0 ? (
                <span className="text-zinc-600">Matches highlight here...</span>
              ) : (
                regexEval.segments.map((seg, idx) =>
                  seg.matched ? (
                    <mark
                      key={idx}
                      className="bg-emerald-400/30 text-emerald-100 rounded px-0.5 border border-emerald-400/40"
                    >
                      {seg.text}
                    </mark>
                  ) : (
                    <span key={idx}>{seg.text}</span>
                  ),
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
