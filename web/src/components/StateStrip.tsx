import { CircleCheck } from "lucide-react";
import { duration } from "../lib/format";
import { stateSpans, type AlertState } from "../lib/alertStates";
import type { Alert } from "../lib/api";
import { StatusIcon, type Level } from "./Status";

const LOOK: Record<AlertState, { level: Level; bar: string; word: string }> = {
  // Pending isn't a problem yet: the dashed "unknown" look. Acknowledged is being handled: info.
  pending: { level: "unknown", bar: "bg-unknown/40", word: "Pending" },
  firing: { level: "bad", bar: "bg-bad/70", word: "Firing" },
  acknowledged: { level: "info", bar: "bg-info/60", word: "Acknowledged" },
};

/**
 * StateStrip is an alert's life at a glance: a bar of how long it was pending, firing and
 * acknowledged, with each stretch also named and timed in words (never colour alone).
 */
export function StateStrip({ alert: a, now = Date.now() }: { alert: Alert & { resolved?: string }; now?: number }) {
  const spans = stateSpans(a);
  if (!spans.length) return null;
  const end = (s: (typeof spans)[number]) => s.to ?? now;
  const total = Math.max(1, end(spans[spans.length - 1]) - spans[0].from);
  return (
    <figure className="space-y-1.5" aria-label="How the alert went">
      <div className="flex h-2 overflow-hidden rounded-full bg-panel-2" aria-hidden>
        {spans.map((s, i) => (
          <span
            key={i}
            className={`${LOOK[s.state].bar} ${i ? "border-l-2 border-panel" : ""}`}
            style={{ width: `${Math.max(3, ((end(s) - s.from) / total) * 100)}%` }}
          />
        ))}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {spans.map((s, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            <StatusIcon level={LOOK[s.state].level} label="" className="size-3.5" />
            <span className="text-fg">{LOOK[s.state].word}</span>
            {duration(Math.max(0, (end(s) - s.from) / 1000))}
            {s.to === undefined && " so far"}
          </span>
        ))}
        {a.resolved && (
          <span className="inline-flex items-center gap-1">
            <CircleCheck className="size-3.5 text-good-ink" aria-hidden />
            <span className="text-fg">Resolved</span>
          </span>
        )}
      </figcaption>
    </figure>
  );
}
