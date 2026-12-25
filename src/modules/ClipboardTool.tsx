import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  History,
  Minimize2,
  Pin,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  getClipboardText,
  setClipboardText,
  type ClipboardHistoryKind,
  type ClipboardKind,
} from "../lib/tauri";
import {
  islandStore,
  useIslandStore,
  type ClipboardHistoryItem,
} from "../store/useIslandStore";

type ToolTab = "history" | ClipboardKind;
type HistoryFilter = "all" | ClipboardHistoryKind;
type JsonViewMode = "tree" | "raw";

interface DecodedJwt {
  headerJson: string;
  payloadJson: string;
  expStatus: { label: string; expired: boolean } | null;
  hasSignature: boolean;
}

const KIND_BADGE: Record<ClipboardHistoryKind, { label: string; classes: string }> = {
  json: { label: "JSON", classes: "bg-emerald-500/20 text-emerald-300 border-emerald-400/30" },
  jwt: { label: "JWT", classes: "bg-amber-500/20 text-amber-300 border-amber-400/30" },
  base64: { label: "B64", classes: "bg-sky-500/20 text-sky-300 border-sky-400/30" },
  timestamp: { label: "TS", classes: "bg-violet-500/20 text-violet-300 border-violet-400/30" },
  url: { label: "URL", classes: "bg-cyan-500/20 text-cyan-300 border-cyan-400/30" },
  cron: { label: "CRON", classes: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/30" },
  text: { label: "TEXT", classes: "bg-white/10 text-zinc-300 border-white/15" },
};

const TAB_LABELS: Array<{ id: ClipboardKind; label: string }> = [
  { id: "json", label: "JSON" },
  { id: "jwt", label: "JWT" },
  { id: "base64", label: "B64" },
  { id: "timestamp", label: "TS" },
  { id: "url", label: "URL" },
  { id: "cron", label: "Cron" },
];

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatSignedRelative(targetMs: number): string {
  const diffSec = Math.round((targetMs - Date.now()) / 1000);
  const absSec = Math.abs(diffSec);
  const human =
    absSec < 60
      ? `${absSec}s`
      : absSec < 3600
        ? `${Math.round(absSec / 60)}m`
        : absSec < 86400
          ? `${Math.round(absSec / 3600)}h`
          : `${Math.round(absSec / 86400)}d`;
  return diffSec >= 0 ? `in ${human}` : `${human} ago`;
}

function decodeBase64UrlToUtf8(segment: string): string {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function decodeBase64ToUtf8(raw: string): string {
  const trimmed = raw.trim();
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function parseJwt(token: string): DecodedJwt | { error: string } {
  const parts = token.trim().split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1]) {
    return { error: "Expected 3 dot-separated JWT segments (header.payload.signature)." };
  }

  try {
    const headerRaw = decodeBase64UrlToUtf8(parts[0]);
    const payloadRaw = decodeBase64UrlToUtf8(parts[1]);
    const headerObj = JSON.parse(headerRaw) as unknown;
    const payloadObj = JSON.parse(payloadRaw) as Record<string, unknown>;

    let expStatus: { label: string; expired: boolean } | null = null;
    if (typeof payloadObj.exp === "number" && Number.isFinite(payloadObj.exp)) {
      const expMs = payloadObj.exp * 1000;
      const rel = formatSignedRelative(expMs);
      expStatus =
        expMs >= Date.now()
          ? { label: `Valid (expires ${rel})`, expired: false }
          : { label: `Expired (${rel})`, expired: true };
    }

    return {
      headerJson: JSON.stringify(headerObj, null, 2),
      payloadJson: JSON.stringify(payloadObj, null, 2),
      expStatus,
      hasSignature: parts[2].length > 0,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Invalid JWT encoding" };
  }
}

function parseUnixTimestamp(raw: string): {
  unit: "seconds" | "milliseconds";
  local: string;
  utc: string;
  relative: string;
  seconds: number;
  millis: number;
} | { error: string } {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { error: "Enter a Unix timestamp in seconds (10 digits) or milliseconds (13 digits)." };
  }

  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return { error: "Timestamp is out of numeric range." };
  }

  const isMillis = trimmed.split(".")[0].length >= 12;
  const millis = isMillis ? Math.round(num) : Math.round(num * 1000);
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) {
    return { error: "Invalid timestamp value." };
  }

  return {
    unit: isMillis ? "milliseconds" : "seconds",
    local: date.toLocaleString(),
    utc: date.toISOString(),
    relative: formatSignedRelative(millis),
    seconds: Math.floor(millis / 1000),
    millis,
  };
}

function parseUrlQuery(raw: string): {
  baseUrl: string;
  hash: string;
  params: Array<{ key: string; value: string }>;
} | { error: string } {
  try {
    const url = new URL(raw.trim());
    const params: Array<{ key: string; value: string }> = [];
    url.searchParams.forEach((value, key) => {
      params.push({ key, value });
    });
    return {
      baseUrl: `${url.origin}${url.pathname}`,
      hash: url.hash,
      params,
    };
  } catch {
    return { error: "Enter a valid http(s) URL (e.g. https://example.com?foo=bar)." };
  }
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function explainCronField(field: string, kind: "min" | "hour" | "dom" | "month" | "dow"): string {
  if (field === "*") {
    switch (kind) {
      case "min": return "every minute";
      case "hour": return "every hour";
      case "dom": return "every day";
      case "month": return "every month";
      case "dow": return "every day of week";
    }
  }
  if (field.startsWith("*/")) {
    const step = field.slice(2);
    const unit =
      kind === "min" ? "minute" : kind === "hour" ? "hour" : kind === "dom" ? "day" : kind === "month" ? "month" : "weekday";
    return `every ${step} ${unit}${step === "1" ? "" : "s"}`;
  }
  if (kind === "month") {
    const n = Number(field);
    if (Number.isInteger(n) && n >= 1 && n <= 12) return MONTH_NAMES[n - 1];
  }
  if (kind === "dow") {
    const n = Number(field);
    if (Number.isInteger(n) && n >= 0 && n <= 7) return DOW_NAMES[n];
  }
  return field;
}

function explainCron(raw: string): {
  summary: string;
  fields: Array<{ label: string; raw: string; desc: string }>;
} | { error: string } {
  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { error: "Expected 5 cron fields: minute hour day-of-month month day-of-week." };
  }

  const [min, hour, dom, month, dow] = parts;
  const fields = [
    { label: "Minute", raw: min, desc: explainCronField(min, "min") },
    { label: "Hour", raw: hour, desc: explainCronField(hour, "hour") },
    { label: "Day (Month)", raw: dom, desc: explainCronField(dom, "dom") },
    { label: "Month", raw: month, desc: explainCronField(month, "month") },
    { label: "Day (Week)", raw: dow, desc: explainCronField(dow, "dow") },
  ];

  let summary = "";
  if (min === "*" && hour === "*" && dom === "*" && month === "*" && dow === "*") {
    summary = "Every minute";
  } else if (min.startsWith("*/") && hour === "*" && dom === "*" && month === "*" && dow === "*") {
    summary = `Every ${min.slice(2)} minutes`;
  } else if (/^\d+$/.test(min) && hour.startsWith("*/") && dom === "*" && month === "*" && dow === "*") {
    summary = `Every ${hour.slice(2)} hours at minute ${min.padStart(2, "0")}`;
  } else if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
    const timeStr = `${hour.padStart(2, "0")}:${min.padStart(2, "0")}`;
    const whenParts: string[] = [];
    if (dom !== "*") whenParts.push(`on day ${dom}`);
    if (month !== "*") whenParts.push(`in ${explainCronField(month, "month")}`);
    if (dow !== "*") whenParts.push(`on ${explainCronField(dow, "dow")}`);
    summary = whenParts.length > 0 ? `At ${timeStr} ${whenParts.join(", ")}` : `Every day at ${timeStr}`;
  } else {
    summary = `${fields[0].desc}, ${fields[1].desc}, ${fields[2].desc}, ${fields[3].desc}, ${fields[4].desc}`;
  }

  return { summary, fields };
}

function detectFormatterTab(text: string): ClipboardKind {
  const trimmed = text.trim();
  const parts = trimmed.split(".");
  if (parts.length === 3 && parts[0].startsWith("eyJ")) return "jwt";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
  if (/^https?:\/\/\S+\?\S+=\S*/i.test(trimmed)) return "url";
  if (/^\d{10}$/.test(trimmed) || /^\d{13}$/.test(trimmed)) return "timestamp";
  if (trimmed.split(/\s+/).length === 5 && /^[\d*/,\-A-Za-z?\s]+$/.test(trimmed)) return "cron";
  return "base64";
}

function joinJsonPath(parentPath: string, key: string | number): string {
  if (typeof key === "number") {
    return `${parentPath}[${key}]`;
  }
  const safeIdent = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key);
  if (!parentPath) {
    return safeIdent ? key : `["${key}"]`;
  }
  return safeIdent ? `${parentPath}.${key}` : `${parentPath}["${key}"]`;
}

interface JsonTreeNodeProps {
  label: string | number | null;
  value: unknown;
  path: string;
  depth: number;
  onCopyPath: (path: string) => void;
  onCopyValue: (val: unknown) => void;
}

function JsonTreeNode({
  label,
  value,
  path,
  depth,
  onCopyPath,
  onCopyValue,
}: JsonTreeNodeProps): React.JSX.Element {
  const isObject = typeof value === "object" && value !== null;
  const isArray = Array.isArray(value);
  const [collapsed, setCollapsed] = useState(depth >= 2);

  if (!isObject) {
    const valueColor =
      typeof value === "string"
        ? "text-emerald-300"
        : typeof value === "number"
          ? "text-sky-300"
          : typeof value === "boolean"
            ? "text-amber-300"
            : "text-zinc-500";

    const displayVal = typeof value === "string" ? `"${value}"` : String(value);

    return (
      <div
        className="flex items-start gap-1 py-0.5 rounded hover:bg-white/[0.04] px-1"
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        {label !== null && (
          <>
            <button
              type="button"
              onClick={() => onCopyPath(path)}
              className="text-violet-300 hover:underline font-mono text-[10px] shrink-0"
              title={`Copy JSON path: ${path}`}
            >
              {typeof label === "number" ? `[${label}]` : `"${label}"`}
            </button>
            <span className="text-zinc-500 font-mono text-[10px]">:</span>
          </>
        )}
        <button
          type="button"
          onClick={() => onCopyValue(value)}
          className={[
            "font-mono text-[10px] text-left break-all hover:underline",
            valueColor,
          ].join(" ")}
          title="Click to copy value"
        >
          {displayVal}
        </button>
      </div>
    );
  }

  const entries: Array<[string | number, unknown]> = isArray
    ? (value as unknown[]).map((v, i) => [i, v])
    : Object.entries(value as Record<string, unknown>);

  const openBracket = isArray ? "[" : "{";
  const closeBracket = isArray ? "]" : "}";

  return (
    <div>
      <div
        className="flex items-center gap-1 py-0.5 rounded hover:bg-white/[0.04] px-1"
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="text-zinc-500 hover:text-zinc-200 p-0.5"
          title={collapsed ? "Expand" : "Collapse"}
        >
          {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>

        {label !== null && (
          <>
            <button
              type="button"
              onClick={() => onCopyPath(path)}
              className="text-violet-300 hover:underline font-mono text-[10px]"
              title={`Copy JSON path: ${path}`}
            >
              {typeof label === "number" ? `[${label}]` : `"${label}"`}
            </button>
            <span className="text-zinc-500 font-mono text-[10px]">:</span>
          </>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="font-mono text-[10px] text-zinc-400"
        >
          {openBracket}
          {collapsed ? ` ... ${entries.length} ${closeBracket}` : ""}
        </button>
      </div>

      {!collapsed && (
        <div>
          {entries.map(([k, v]) => {
            const childPath = joinJsonPath(path, k);
            return (
              <JsonTreeNode
                key={String(k)}
                label={k}
                value={v}
                path={childPath}
                depth={depth + 1}
                onCopyPath={onCopyPath}
                onCopyValue={onCopyValue}
              />
            );
          })}
          <div
            className="font-mono text-[10px] text-zinc-400 py-0.5"
            style={{ paddingLeft: `${depth * 12 + 20}px` }}
          >
            {closeBracket}
          </div>
        </div>
      )}
    </div>
  );
}

export function ClipboardTool(): React.JSX.Element {
  const clipboardAlert = useIslandStore((s) => s.clipboardAlert);
  const droppedPayload = useIslandStore((s) => s.droppedPayload);
  const history = useIslandStore((s) => s.clipboardHistory);

  const [tab, setTab] = useState<ToolTab>(clipboardAlert?.kind ?? "history");
  const [jsonView, setJsonView] = useState<JsonViewMode>("tree");
  const [input, setInput] = useState<string>("");
  const [output, setOutput] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [statusNote, setStatusNote] = useState<string>("");
  const [copiedId, setCopiedId] = useState<string>("");
  const [historyQuery, setHistoryQuery] = useState<string>("");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");

  const flashStatus = useCallback((msg: string) => {
    setStatusNote(msg);
    window.setTimeout(() => {
      setStatusNote((prev) => (prev === msg ? "" : prev));
    }, 1600);
  }, []);

  const applyPayloadToFormatter = useCallback((text: string, targetTab: ClipboardKind) => {
    setError("");
    setInput(text);
    setTab(targetTab);

    if (targetTab === "json" && text.trim()) {
      try {
        const parsed = JSON.parse(text) as unknown;
        setOutput(JSON.stringify(parsed, null, 2));
      } catch (err) {
        setOutput("");
        setError(err instanceof Error ? err.message : "Invalid JSON");
      }
    } else if (targetTab === "base64" && text.trim()) {
      try {
        setOutput(decodeBase64ToUtf8(text));
      } catch {
        setOutput("");
      }
    } else {
      setOutput("");
    }
  }, []);

  const loadFromClipboard = useCallback(
    async (preferredTab?: ClipboardKind) => {
      setError("");
      try {
        const text = await getClipboardText();
        const targetTab = preferredTab ?? detectFormatterTab(text);
        applyPayloadToFormatter(text, targetTab);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to read clipboard");
      }
    },
    [applyPayloadToFormatter],
  );

  useEffect(() => {
    if (droppedPayload) {
      if (droppedPayload.kind === "json") {
        applyPayloadToFormatter(droppedPayload.text, "json");
      } else {
        setError("");
        setTab("base64");
        setInput(
          droppedPayload.filename
            ? `[Dropped image: ${droppedPayload.filename}]`
            : "[Dropped image]",
        );
        setOutput(droppedPayload.text);
      }
      islandStore.clearDroppedPayload();
      return;
    }

    if (clipboardAlert) {
      void loadFromClipboard(clipboardAlert.kind);
    } else if (tab !== "history" && !input) {
      void loadFromClipboard();
    }
  }, [droppedPayload, clipboardAlert, loadFromClipboard, applyPayloadToFormatter, tab, input]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return history.filter((item) => {
      if (historyFilter !== "all" && item.kind !== historyFilter) return false;
      if (!q) return true;
      return item.text.toLowerCase().includes(q);
    });
  }, [history, historyFilter, historyQuery]);

  const parsedJson = useMemo(() => {
    if (tab !== "json" || !input.trim()) return null;
    try {
      return { ok: true as const, value: JSON.parse(input) as unknown };
    } catch (err) {
      return { ok: false as const, message: err instanceof Error ? err.message : "Invalid JSON" };
    }
  }, [tab, input]);

  const jwtResult = useMemo(() => {
    if (tab !== "jwt" || !input.trim()) return null;
    return parseJwt(input);
  }, [tab, input]);

  const tsResult = useMemo(() => {
    if (tab !== "timestamp" || !input.trim()) return null;
    return parseUnixTimestamp(input);
  }, [tab, input]);

  const urlResult = useMemo(() => {
    if (tab !== "url" || !input.trim()) return null;
    return parseUrlQuery(input);
  }, [tab, input]);

  const cronResult = useMemo(() => {
    if (tab !== "cron" || !input.trim()) return null;
    return explainCron(input);
  }, [tab, input]);

  const handleCopy = async (textToCopy: string, key = "main", note?: string) => {
    if (!textToCopy) return;
    try {
      await setClipboardText(textToCopy);
      setCopiedId(key);
      if (note) flashStatus(note);
      window.setTimeout(() => setCopiedId(""), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to copy");
    }
  };

  const handleInspectHistoryItem = (item: ClipboardHistoryItem) => {
    const targetTab: ClipboardKind =
      item.kind === "text" ? detectFormatterTab(item.text) : item.kind;
    applyPayloadToFormatter(item.text, targetTab);
  };

  const handleJsonPretty = () => {
    setError("");
    try {
      const parsed = JSON.parse(input) as unknown;
      setOutput(JSON.stringify(parsed, null, 2));
      setJsonView("raw");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const handleJsonMinify = () => {
    setError("");
    try {
      const parsed = JSON.parse(input) as unknown;
      setOutput(JSON.stringify(parsed));
      setJsonView("raw");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const handleB64Decode = () => {
    setError("");
    try {
      setOutput(decodeBase64ToUtf8(input));
    } catch {
      setError("Input is not valid Base64 / UTF-8 text.");
    }
  };

  const handleB64Encode = () => {
    setError("");
    try {
      setOutput(encodeUtf8ToBase64(input));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to encode Base64");
    }
  };

  return (
    <div className="h-full flex flex-col gap-2 text-xs text-zinc-200">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/10 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              setTab("history");
              setError("");
            }}
            className={[
              "px-1.5 py-1 rounded-md text-[10px] font-medium flex items-center gap-1 transition-colors shrink-0",
              tab === "history"
                ? "bg-white/15 text-white"
                : "text-zinc-400 hover:text-zinc-200",
            ].join(" ")}
          >
            <History className="w-3 h-3" />
            <span>{history.length}</span>
          </button>

          {TAB_LABELS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError("");
              }}
              className={[
                "px-1.5 py-1 rounded-md text-[10px] font-medium transition-colors shrink-0",
                tab === id
                  ? "bg-white/15 text-white"
                  : "text-zinc-400 hover:text-zinc-200",
              ].join(" ")}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {tab === "history" ? (
            <button
              type="button"
              onClick={() => islandStore.clearUnpinnedClipboardHistory()}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-[10px] flex items-center gap-1 text-zinc-300 hover:text-rose-200"
              title="Clear unpinned clipboard history"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void loadFromClipboard(tab)}
                className="px-1.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[10px] flex items-center gap-1 text-zinc-300"
                title="Reload from clipboard"
              >
                <ClipboardPaste className="w-3 h-3" />
              </button>

              {tab === "json" && (
                <>
                  <button
                    type="button"
                    onClick={() => setJsonView((v) => (v === "tree" ? "raw" : "tree"))}
                    className="px-1.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[10px] text-zinc-200"
                    title="Toggle JSON Tree / Raw output"
                  >
                    {jsonView === "tree" ? "Raw" : "Tree"}
                  </button>
                  <button
                    type="button"
                    onClick={handleJsonPretty}
                    className="px-1.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] flex items-center gap-0.5"
                    title="Pretty-print JSON"
                  >
                    <Sparkles className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={handleJsonMinify}
                    className="px-1.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[10px] flex items-center gap-0.5"
                    title="Minify JSON"
                  >
                    <Minimize2 className="w-3 h-3" />
                  </button>
                </>
              )}

              {tab === "base64" && (
                <>
                  <button
                    type="button"
                    onClick={handleB64Decode}
                    className="px-1.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-[10px]"
                  >
                    Dec
                  </button>
                  <button
                    type="button"
                    onClick={handleB64Encode}
                    className="px-1.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[10px]"
                  >
                    Enc
                  </button>
                </>
              )}

              {(tab === "json" || tab === "base64") && (
                <button
                  type="button"
                  onClick={() => void handleCopy(output || input)}
                  className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[10px] flex items-center gap-1"
                >
                  {copiedId === "main" ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedId === "main" ? "Copied" : "Copy"}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {tab === "history" && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3 h-3 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Search copied history..."
                className="w-full pl-7 pr-2 py-1 rounded-lg bg-black/40 border border-white/10 text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50"
              />
            </div>

            <div className="flex items-center gap-0.5 bg-white/[0.04] p-0.5 rounded-lg border border-white/10">
              {(["all", "text", "json", "jwt", "base64", "timestamp", "url", "cron"] as HistoryFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setHistoryFilter(f)}
                  className={[
                    "px-1 py-0.5 rounded text-[9px] uppercase font-medium transition-colors",
                    historyFilter === f
                      ? "bg-white/15 text-white"
                      : "text-zinc-400 hover:text-zinc-200",
                  ].join(" ")}
                >
                  {f === "base64" ? "b64" : f === "timestamp" ? "ts" : f}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
            {filteredHistory.length === 0 ? (
              <div className="h-full flex items-center justify-center text-zinc-500 text-[11px] px-4 text-center">
                {history.length === 0
                  ? "Copied snippets will appear here automatically (password-manager items are ignored)."
                  : "No matching clipboard entries."}
              </div>
            ) : (
              filteredHistory.map((item) => {
                const badge = KIND_BADGE[item.kind];
                return (
                  <div
                    key={item.id}
                    className="px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.04] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span
                          className={[
                            "px-1.5 py-0.2 rounded border text-[9px] font-semibold",
                            badge.classes,
                          ].join(" ")}
                        >
                          {badge.label}
                        </span>
                        <span className="text-[10px] text-zinc-500">
                          {formatRelativeTime(item.timestamp)}
                        </span>
                        {item.pinned && (
                          <span className="text-[9px] text-amber-300 font-medium">Pinned</span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-zinc-200 truncate" title={item.text}>
                        {item.preview || item.text}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => islandStore.togglePinClipboardItem(item.id)}
                        className={[
                          "p-1 rounded-md transition-colors",
                          item.pinned
                            ? "text-amber-300 bg-amber-500/15 hover:bg-amber-500/25"
                            : "text-zinc-500 hover:text-zinc-200 hover:bg-white/10",
                        ].join(" ")}
                        title={item.pinned ? "Unpin" : "Pin"}
                      >
                        <Pin className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleInspectHistoryItem(item)}
                        className="p-1 rounded-md text-zinc-400 hover:text-sky-300 hover:bg-white/10 transition-colors"
                        title="Open in formatter"
                      >
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(item.text, item.id)}
                        className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-medium text-white flex items-center gap-1 transition-colors"
                        title="Copy back to clipboard"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedId === item.id ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        onClick={() => islandStore.deleteClipboardItem(item.id)}
                        className="p-1 rounded-md text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15 transition-colors"
                        title="Delete entry"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === "jwt" && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste JWT token (header.payload.signature)..."
            className="h-14 shrink-0 w-full rounded-xl bg-black/40 border border-white/10 p-2 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400/50 resize-none"
          />

          {jwtResult && "error" in jwtResult ? (
            <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[11px]">
              {jwtResult.error}
            </div>
          ) : jwtResult ? (
            <div className="flex-1 min-h-0 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5">
                  {jwtResult.expStatus ? (
                    <span
                      className={[
                        "px-2 py-0.5 rounded-md border font-medium",
                        jwtResult.expStatus.expired
                          ? "bg-rose-500/15 border-rose-400/30 text-rose-300"
                          : "bg-emerald-500/15 border-emerald-400/30 text-emerald-300",
                      ].join(" ")}
                    >
                      {jwtResult.expStatus.label}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-zinc-400">
                      No exp claim
                    </span>
                  )}
                  <span className="text-zinc-500">
                    {jwtResult.hasSignature ? "Signed" : "Unsigned"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(jwtResult.payloadJson, "jwt")}
                  className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] flex items-center gap-1"
                >
                  {copiedId === "jwt" ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  Copy Payload
                </button>
              </div>

              <div className="flex-1 min-h-0 grid grid-cols-2 gap-2">
                <pre className="rounded-xl bg-black/40 border border-white/10 p-2 font-mono text-[10px] text-amber-200 overflow-auto">
                  {jwtResult.headerJson}
                </pre>
                <pre className="rounded-xl bg-black/40 border border-white/10 p-2 font-mono text-[10px] text-emerald-200 overflow-auto">
                  {jwtResult.payloadJson}
                </pre>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-zinc-500 text-[11px]">
              Copy or paste a JWT to inspect its claims and expiration.
            </div>
          )}
        </div>
      )}

      {tab === "timestamp" && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Unix timestamp (e.g. 1700000000 or 1700000000000)..."
            className="w-full rounded-xl bg-black/40 border border-white/10 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-violet-400/50"
          />

          {tsResult && "error" in tsResult ? (
            <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-300 text-[11px]">
              {tsResult.error}
            </div>
          ) : tsResult ? (
            <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
              {[
                { label: "Local", value: tsResult.local },
                { label: "UTC ISO", value: tsResult.utc },
                { label: "Relative", value: `${tsResult.relative} (${tsResult.unit})` },
                { label: "Seconds", value: String(tsResult.seconds) },
                { label: "Millis", value: String(tsResult.millis) },
              ].map((row) => (
                <button
                  key={row.label}
                  type="button"
                  onClick={() => void handleCopy(row.value, `ts-${row.label}`)}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-white/[0.04] text-left"
                >
                  <span className="text-[10px] font-semibold text-zinc-400 w-16 shrink-0">
                    {row.label}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-100 truncate flex-1">
                    {row.value}
                  </span>
                  {copiedId === `ts-${row.label}` ? (
                    <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-3 h-3 text-zinc-500 shrink-0" />
                  )}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-zinc-500 text-[11px]">
              Copy or enter a Unix timestamp to convert Local & UTC times.
            </div>
          )}
        </div>
      )}

      {tab === "url" && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://api.example.com/v1/items?page=2&sort=desc"
            className="w-full rounded-xl bg-black/40 border border-white/10 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/50"
          />

          {urlResult && "error" in urlResult ? (
            <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-300 text-[11px]">
              {urlResult.error}
            </div>
          ) : urlResult ? (
            <div className="flex-1 min-h-0 flex flex-col gap-1.5">
              <div className="px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-cyan-200 truncate">
                  {urlResult.baseUrl}
                  {urlResult.hash}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      JSON.stringify(
                        Object.fromEntries(urlResult.params.map((p) => [p.key, p.value])),
                        null,
                        2,
                      ),
                      "url-json",
                    )
                  }
                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] shrink-0"
                >
                  {copiedId === "url-json" ? "Copied" : "JSON"}
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
                {urlResult.params.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-zinc-500 text-[11px]">
                    No query parameters in this URL.
                  </div>
                ) : (
                  urlResult.params.map((param, idx) => (
                    <button
                      key={`${param.key}-${idx}`}
                      type="button"
                      onClick={() => void handleCopy(param.value, `url-${idx}`)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 hover:bg-white/[0.04] text-left"
                    >
                      <span className="font-mono text-[10px] text-cyan-300 w-28 truncate shrink-0">
                        {param.key}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-100 truncate flex-1">
                        {param.value || '""'}
                      </span>
                      {copiedId === `url-${idx}` ? (
                        <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 text-zinc-500 shrink-0" />
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-zinc-500 text-[11px]">
              Paste a URL with query parameters to inspect its key-value pairs.
            </div>
          )}
        </div>
      )}

      {tab === "cron" && (
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="*/5 * * * *"
            className="w-full rounded-xl bg-black/40 border border-white/10 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-fuchsia-400/50"
          />

          {cronResult && "error" in cronResult ? (
            <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-300 text-[11px]">
              {cronResult.error}
            </div>
          ) : cronResult ? (
            <div className="flex-1 min-h-0 flex flex-col gap-2">
              <div className="p-2 rounded-xl bg-fuchsia-500/10 border border-fuchsia-400/25 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fuchsia-100">
                  {cronResult.summary}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy(cronResult.summary, "cron-summary")}
                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] shrink-0"
                >
                  {copiedId === "cron-summary" ? "Copied" : "Copy"}
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
                {cronResult.fields.map((f) => (
                  <div
                    key={f.label}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-zinc-400 w-24 shrink-0">{f.label}</span>
                    <span className="font-mono text-fuchsia-300 w-16 shrink-0">{f.raw}</span>
                    <span className="text-zinc-200 truncate flex-1 text-right">{f.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-zinc-500 text-[11px]">
              Enter a 5-field cron expression (e.g. 0 9 * * 1-5).
            </div>
          )}
        </div>
      )}

      {(tab === "json" || tab === "base64") && (
        <div className="flex-1 min-h-0 flex flex-col gap-1.5">
          <div className="flex-1 min-h-0 grid grid-cols-2 gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={tab === "json" ? "Raw JSON..." : "Plain text or Base64..."}
              className="h-full w-full rounded-xl bg-black/40 border border-white/10 p-2 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50 resize-none"
            />

            {tab === "json" && jsonView === "tree" && parsedJson?.ok ? (
              <div className="h-full w-full rounded-xl bg-black/30 border border-white/10 p-1.5 overflow-auto">
                <JsonTreeNode
                  label={null}
                  value={parsedJson.value}
                  path=""
                  depth={0}
                  onCopyPath={(path) =>
                    void handleCopy(path, "json-path", `Copied path: ${path}`)
                  }
                  onCopyValue={(val) => {
                    const str = typeof val === "string" ? val : JSON.stringify(val);
                    void handleCopy(str, "json-val", "Copied value");
                  }}
                />
              </div>
            ) : (
              <textarea
                readOnly
                value={output}
                placeholder="Formatted / decoded output..."
                className="h-full w-full rounded-xl bg-black/30 border border-white/10 p-2 font-mono text-[11px] text-emerald-200 placeholder:text-zinc-600 focus:outline-none resize-none"
              />
            )}
          </div>

          <div className="h-5 flex items-center justify-between text-[11px]">
            {error ? (
              <span className="text-rose-400 truncate">{error}</span>
            ) : statusNote ? (
              <span className="text-sky-300 truncate">{statusNote}</span>
            ) : tab === "json" && parsedJson ? (
              <span className={parsedJson.ok ? "text-emerald-400" : "text-rose-400 truncate"}>
                {parsedJson.ok
                  ? jsonView === "tree"
                    ? "Valid JSON • Click key for path, value to copy"
                    : "Valid JSON"
                  : parsedJson.message}
              </span>
            ) : (
              <span className="text-zinc-500">Ready</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
