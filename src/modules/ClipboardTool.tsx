import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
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
  text: { label: "TEXT", classes: "bg-white/10 text-zinc-300 border-white/15" },
};

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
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
      const diffSec = Math.round((expMs - Date.now()) / 1000);
      const absSec = Math.abs(diffSec);
      const human =
        absSec < 60
          ? `${absSec}s`
          : absSec < 3600
            ? `${Math.round(absSec / 60)}m`
            : absSec < 86400
              ? `${Math.round(absSec / 3600)}h`
              : `${Math.round(absSec / 86400)}d`;

      expStatus =
        diffSec >= 0
          ? { label: `Valid (expires in ${human})`, expired: false }
          : { label: `Expired (${human} ago)`, expired: true };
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

function detectFormatterTab(text: string): ClipboardKind {
  const trimmed = text.trim();
  const parts = trimmed.split(".");
  if (parts.length === 3 && parts[0].startsWith("eyJ")) {
    return "jwt";
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return "json";
  }
  return "base64";
}

export function ClipboardTool(): React.JSX.Element {
  const clipboardAlert = useIslandStore((s) => s.clipboardAlert);
  const history = useIslandStore((s) => s.clipboardHistory);

  const [tab, setTab] = useState<ToolTab>(clipboardAlert?.kind ?? "history");
  const [input, setInput] = useState<string>("");
  const [output, setOutput] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [copiedId, setCopiedId] = useState<string>("");
  const [historyQuery, setHistoryQuery] = useState<string>("");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");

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
    if (clipboardAlert) {
      void loadFromClipboard(clipboardAlert.kind);
    } else if (tab !== "history" && !input) {
      void loadFromClipboard();
    }
  }, [clipboardAlert, loadFromClipboard, tab, input]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return history.filter((item) => {
      if (historyFilter !== "all" && item.kind !== historyFilter) return false;
      if (!q) return true;
      return item.text.toLowerCase().includes(q);
    });
  }, [history, historyFilter, historyQuery]);

  const jwtResult = useMemo(() => {
    if (tab !== "jwt" || !input.trim()) return null;
    return parseJwt(input);
  }, [tab, input]);

  const jsonValid = useMemo(() => {
    if (tab !== "json" || !input.trim()) return null;
    try {
      JSON.parse(input);
      return { valid: true, message: "Valid JSON" };
    } catch (err) {
      return { valid: false, message: err instanceof Error ? err.message : "Invalid JSON" };
    }
  }, [tab, input]);

  const handleCopy = async (textToCopy: string, key = "main") => {
    if (!textToCopy) return;
    try {
      await setClipboardText(textToCopy);
      setCopiedId(key);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid JSON");
    }
  };

  const handleJsonMinify = () => {
    setError("");
    try {
      const parsed = JSON.parse(input) as unknown;
      setOutput(JSON.stringify(parsed));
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
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-white/[0.04] p-0.5 rounded-lg border border-white/10">
          <button
            type="button"
            onClick={() => {
              setTab("history");
              setError("");
            }}
            className={[
              "px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors",
              tab === "history"
                ? "bg-white/15 text-white"
                : "text-zinc-400 hover:text-zinc-200",
            ].join(" ")}
          >
            <History className="w-3 h-3" />
            <span>History</span>
            <span className="text-[10px] font-mono text-zinc-400">({history.length})</span>
          </button>

          {(["json", "jwt", "base64"] as ClipboardKind[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setError("");
              }}
              className={[
                "px-2 py-1 rounded-md text-[11px] font-medium uppercase transition-colors",
                tab === t
                  ? "bg-white/15 text-white"
                  : "text-zinc-400 hover:text-zinc-200",
              ].join(" ")}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {tab === "history" ? (
            <button
              type="button"
              onClick={() => islandStore.clearUnpinnedClipboardHistory()}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-[11px] flex items-center gap-1 text-zinc-300 hover:text-rose-200"
              title="Clear unpinned clipboard history"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void loadFromClipboard()}
                className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[11px] flex items-center gap-1 text-zinc-300"
                title="Reload from clipboard"
              >
                <ClipboardPaste className="w-3 h-3" />
                Paste
              </button>

              {tab === "json" && (
                <>
                  <button
                    type="button"
                    onClick={handleJsonPretty}
                    className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[11px] flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" />
                    Pretty
                  </button>
                  <button
                    type="button"
                    onClick={handleJsonMinify}
                    className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[11px] flex items-center gap-1"
                  >
                    <Minimize2 className="w-3 h-3" />
                    Minify
                  </button>
                </>
              )}

              {tab === "base64" && (
                <>
                  <button
                    type="button"
                    onClick={handleB64Decode}
                    className="px-2 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 text-[11px]"
                  >
                    Decode
                  </button>
                  <button
                    type="button"
                    onClick={handleB64Encode}
                    className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/12 text-[11px]"
                  >
                    Encode
                  </button>
                </>
              )}

              {tab !== "jwt" && (
                <button
                  type="button"
                  onClick={() => void handleCopy(output || input)}
                  className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] flex items-center gap-1"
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

      {tab === "history" ? (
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
              {(["all", "text", "json", "jwt", "base64"] as HistoryFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setHistoryFilter(f)}
                  className={[
                    "px-1.5 py-0.5 rounded text-[10px] uppercase font-medium transition-colors",
                    historyFilter === f
                      ? "bg-white/15 text-white"
                      : "text-zinc-400 hover:text-zinc-200",
                  ].join(" ")}
                >
                  {f === "base64" ? "b64" : f}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto rounded-xl bg-black/30 border border-white/10 divide-y divide-white/[0.06]">
            {filteredHistory.length === 0 ? (
              <div className="h-full flex items-center justify-center text-zinc-500 text-[11px] px-4 text-center">
                {history.length === 0
                  ? "Copied text, JSON, JWTs, and Base64 strings will appear here automatically."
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
                      <div
                        className="font-mono text-[11px] text-zinc-200 truncate"
                        title={item.text}
                      >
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
      ) : tab === "jwt" ? (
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
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-1.5">
          <div className="flex-1 min-h-0 grid grid-cols-2 gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={tab === "json" ? "Raw JSON..." : "Plain text or Base64..."}
              className="h-full w-full rounded-xl bg-black/40 border border-white/10 p-2 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/50 resize-none"
            />
            <textarea
              readOnly
              value={output}
              placeholder="Formatted / decoded output..."
              className="h-full w-full rounded-xl bg-black/30 border border-white/10 p-2 font-mono text-[11px] text-emerald-200 placeholder:text-zinc-600 focus:outline-none resize-none"
            />
          </div>

          <div className="h-5 flex items-center justify-between text-[11px]">
            {error ? (
              <span className="text-rose-400 truncate">{error}</span>
            ) : tab === "json" && jsonValid ? (
              <span className={jsonValid.valid ? "text-emerald-400" : "text-rose-400 truncate"}>
                {jsonValid.message}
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
