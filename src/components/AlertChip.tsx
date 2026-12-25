import React, { useEffect, useState } from "react";
import { Binary, Braces, CalendarClock, Clock, KeyRound, Link2, X } from "lucide-react";
import type { ClipboardDetectedPayload, ClipboardKind } from "../lib/tauri";

interface AlertChipProps {
  alert: ClipboardDetectedPayload;
  onAction: () => void;
  onDismiss: () => void;
}

const KIND_META: Record<
  ClipboardKind,
  { badge: string; cta: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  json: {
    badge: "JSON",
    cta: "Format JSON",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-400/30",
    icon: Braces,
  },
  jwt: {
    badge: "JWT",
    cta: "Decode JWT",
    badgeClass: "bg-amber-500/20 text-amber-300 border-amber-400/30",
    icon: KeyRound,
  },
  base64: {
    badge: "B64",
    cta: "Decode B64",
    badgeClass: "bg-sky-500/20 text-sky-300 border-sky-400/30",
    icon: Binary,
  },
  timestamp: {
    badge: "TS",
    cta: "Convert Time",
    badgeClass: "bg-violet-500/20 text-violet-300 border-violet-400/30",
    icon: Clock,
  },
  url: {
    badge: "URL",
    cta: "Parse Query",
    badgeClass: "bg-cyan-500/20 text-cyan-300 border-cyan-400/30",
    icon: Link2,
  },
  cron: {
    badge: "CRON",
    cta: "Explain Cron",
    badgeClass: "bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/30",
    icon: CalendarClock,
  },
};

export function AlertChip({ alert, onAction, onDismiss }: AlertChipProps): React.JSX.Element {
  const [paused, setPaused] = useState(false);
  const meta = KIND_META[alert.kind];
  const Icon = meta.icon;

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [alert, paused, onDismiss]);

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="w-full flex items-center justify-between gap-2"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span
          className={[
            "shrink-0 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold flex items-center gap-1",
            meta.badgeClass,
          ].join(" ")}
        >
          <Icon className="w-3 h-3" />
          {meta.badge}
        </span>
        <span className="text-[11px] text-zinc-400 font-mono truncate" title={alert.preview}>
          {alert.preview}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onAction}
          className="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-medium text-white transition-colors whitespace-nowrap"
        >
          {meta.cta}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          title="Dismiss"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}
