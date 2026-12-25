import React, { useEffect, useMemo, useState } from "react";
import { Check, ClipboardPaste, Copy, Plus, Regex, StickyNote, Trash2 } from "lucide-react";
import { getClipboardText, setClipboardText } from "../lib/tauri";

type SubMode = "scratchpad" | "regex";
type RegexFlag = "g" | "i" | "m";
type RegexPreviewMode = "matches" | "replace";

const LEGACY_SCRATCHPAD_KEY = "devisland.scratchpad";
const SCRATCHPAD_TABS_KEY = "devisland.scratchpadTabs";
const SCRATCHPAD_ACTIVE_TAB_KEY = "devisland.scratchpadActiveTab";
const MAX_TABS = 5;

interface ScratchpadTab {
  id: string;
  label: string;
  content: string;
}

interface HighlightSegment {
  text: string;
  matched: boolean;
}

function loadScratchpadTabs(): ScratchpadTab[] {
  try {
    const raw = localStorage.getItem(SCRATCHPAD_TABS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length >= 3) {
        return parsed.slice(0, MAX_TABS).map((item, idx) => ({
          id: typeof (item as ScratchpadTab)?.id === "string" ? (item as ScratchpadTab).id : `tab-${idx + 1}`,
          label: typeof (item as ScratchpadTab)?.label === "string" ? (item as ScratchpadTab).label : `${idx + 1}`,
          content: typeof (item as ScratchpadTab)?.content === "string" ? (item as ScratchpadTab).content : "",
        }));
      }
    }
    const legacy = localStorage.getItem(LEGACY_SCRATCHPAD_KEY) ?? "";
    return [
      { id: "tab-1", label: "Note 1", content: legacy },
      { id: "tab-2", label: "Note 2", content: "" },
      { id: "tab-3", label: "Note 3", content: "" },
      { id: "tab-4", label: "Note 4", content: "" },
    ];
  } catch {
    return [
      { id: "tab-1", label: "Note 1", content: "" },
      { id: "tab-2", label: "Note 2", content: "" },
      { id: "tab-3", label: "Note 3", content: "" },
      { id: "tab-4", label: "Note 4", content: "" },
    ];
  }
}

function loadActiveTabIndex(tabCount: number): number {
  try {
    const raw = localStorage.getItem(SCRATCHPAD_ACTIVE_TAB_KEY);
    const idx = raw ? Number(raw) : 0;
    return Number.isInteger(idx) && idx >= 0 && idx < tabCount ? idx : 0;
  } catch {
    return 0;
  }
}

function evaluateRegex(
  source: string,
  pattern: string,
  flags: Record<RegexFlag, boolean>,
  replacePattern: string,
): {
  segments: HighlightSegment[];
  matchCount: number;
  replacedText: string;
  error: string;
} {
  if (!pattern) {
    return {
      segments: [{ text: source, matched: false }],
      matchCount: 0,
      replacedText: source,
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
      replacedText: source,
      error: err instanceof Error ? err.message : "Invalid regular expression",
    };
  }

  if (!source) {
    return { segments: [], matchCount: 0, replacedText: "", error: "" };
  }

  const replacedText = source.replace(new RegExp(pattern, flagStr), replacePattern);
  const segments: HighlightSegment[] = [];
  let matchCount = 0;

  if (!flags.g) {
    const m = regex.exec(source);
    if (!m) {
      return {
        segments: [{ text: source, matched: false }],
        matchCount: 0,
        replacedText,
        error: "",
      };
    }
    const start = m.index;
    const end = start + m[0].length;
    if (start > 0) segments.push({ text: source.slice(0, start), matched: false });
    if (end > start) segments.push({ text: source.slice(start, end), matched: true });
    if (end < source.length) segments.push({ text: source.slice(end), matched: false });
    return { segments, matchCount: 1, replacedText, error: "" };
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
      if (regex.lastIndex >= source.length) break;
      regex.lastIndex += 1;
    }
  }

  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), matched: false });
  }

  return { segments, matchCount, replacedText, error: "" };
}

export function ScratchpadTool(): React.JSX.Element {
  const [subMode, setSubMode] = useState<SubMode>("scratchpad");
  const [tabs, setTabs] = useState<ScratchpadTab[]>(loadScratchpadTabs);
  const [activeTabIdx, setActiveTabIdx] = useState<number>(() =>
    loadActiveTabIndex(loadScratchpadTabs().length),
  );
  const [copiedKey, setCopiedKey] = useState<string>("");

  const [pattern, setPattern] = useState<string>("\\b(\\d{2,5})\\b");
  const [replacePattern, setReplacePattern] = useState<string>("PORT_$1");
  const [previewMode, setPreviewMode] = useState<RegexPreviewMode>("matches");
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
      localStorage.setItem(SCRATCHPAD_TABS_KEY, JSON.stringify(tabs));
    } catch {
      // Ignore storage quota issues
    }
  }, [tabs]);

  useEffect(() => {
    try {
      localStorage.setItem(SCRATCHPAD_ACTIVE_TAB_KEY, String(activeTabIdx));
    } catch {
      // Ignore storage quota issues
    }
  }, [activeTabIdx]);

  const currentTab = tabs[activeTabIdx] ?? tabs[0];

  const regexEval = useMemo(
    () => evaluateRegex(testText, pattern, flags, replacePattern),
    [testText, pattern, flags, replacePattern],
  );

  const updateCurrentNote = (content: string) => {
    setTabs((prev) =>
      prev.map((tab, idx) => (idx === activeTabIdx ? { ...tab, content } : tab)),
    );
  };

  const addMiniTab = () => {
    if (tabs.length >= MAX_TABS) return;
    const nextIdx = tabs.length;
    setTabs((prev) => [
      ...prev,
      { id: `tab-${Date.now()}`, label: `Note ${nextIdx + 1}`, content: "" },
    ]);
    setActiveTabIdx(nextIdx);
  };

  const handleCopy = async (text: string, key: string) => {
    if (!text) return;
    try {
      await setClipboardText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(""), 1200);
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

  const notes = currentTab.content;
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
              onClick={() => void handleCopy(notes, "notes")}
              className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] flex items-center gap-1"
            >
              {copiedKey === "notes" ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              {copiedKey === "notes" ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => updateCurrentNote("")}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-zinc-300 hover:text-rose-200 text-[11px] flex items-center gap-1"
              title="Clear active note tab"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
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
              {regexEval.error
                ? "Invalid"
                : `${regexEval.matchCount} match${regexEval.matchCount === 1 ? "" : "es"}`}
            </span>
            <button
              type="button"
              onClick={() => void handlePasteTestText()}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[10px] flex items-center gap-1 text-zinc-300"
              title="Load test string from clipboard"
            >
              <ClipboardPaste className="w-3 h-3" />
              Clip
            </button>
            <button
              type="button"
              onClick={() => void handleCopy(regexEval.replacedText, "regex-out")}
              className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[10px] flex items-center gap-1"
              title="Copy transformed output"
            >
              {copiedKey === "regex-out" ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              {copiedKey === "regex-out" ? "Copied" : "Copy"}
            </button>
          </div>
        )}
      </div>

      {subMode === "scratchpad" ? (
        <div className="flex-1 min-h-0 flex flex-col gap-1.5">
          <div className="flex items-center gap-1">
            {tabs.map((tab, idx) => {
              const active = idx === activeTabIdx;
              const hasContent = tab.content.trim().length > 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTabIdx(idx)}
                  className={[
                    "px-2.5 py-1 rounded-lg text-[10px] font-medium flex items-center gap-1.5 border transition-colors",
                    active
                      ? "bg-white/15 border-white/20 text-white"
                      : "bg-white/[0.03] border-white/10 text-zinc-400 hover:text-zinc-200",
                  ].join(" ")}
                >
                  <span>{tab.label}</span>
                  {hasContent && (
                    <span
                      className={[
                        "w-1.5 h-1.5 rounded-full",
                        active ? "bg-emerald-400" : "bg-sky-400/70",
                      ].join(" ")}
                    />
                  )}
                </button>
              );
            })}
            {tabs.length < MAX_TABS && (
              <button
                type="button"
                onClick={addMiniTab}
                className="p-1 rounded-lg bg-white/[0.04] hover:bg-white/10 border border-white/10 text-zinc-400 hover:text-white"
                title="Add snippet tab (max 5)"
              >
                <Plus className="w-3 h-3" />
              </button>
            )}
          </div>

          <textarea
            value={notes}
            onChange={(e) => updateCurrentNote(e.target.value)}
            placeholder={`Write snippets in ${currentTab.label} (auto-saved locally)...`}
            className="flex-1 min-h-0 w-full rounded-xl bg-black/40 border border-white/10 p-2.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50 resize-none"
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-1.5">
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

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={replacePattern}
              onChange={(e) => {
                setReplacePattern(e.target.value);
                setPreviewMode("replace");
              }}
              placeholder="Replace with... (supports $1, $2)"
              className="flex-1 rounded-lg bg-black/40 border border-white/10 px-2 py-1 font-mono text-[11px] text-emerald-200 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-400/50"
            />
            <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => setPreviewMode("matches")}
                className={[
                  "px-2 py-0.5 rounded text-[10px] font-medium transition-colors",
                  previewMode === "matches"
                    ? "bg-white/15 text-white"
                    : "text-zinc-400 hover:text-zinc-200",
                ].join(" ")}
              >
                Matches
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("replace")}
                className={[
                  "px-2 py-0.5 rounded text-[10px] font-medium transition-colors",
                  previewMode === "replace"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-200",
                ].join(" ")}
              >
                Replace
              </button>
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

            {previewMode === "replace" ? (
              <pre className="h-full w-full rounded-xl bg-black/30 border border-white/10 p-2 font-mono text-[11px] text-emerald-200 overflow-auto whitespace-pre-wrap break-words">
                {regexEval.replacedText || (
                  <span className="text-zinc-600">Replaced output appears here...</span>
                )}
              </pre>
            ) : (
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
            )}
          </div>
        </div>
      )}
    </div>
  );
}
