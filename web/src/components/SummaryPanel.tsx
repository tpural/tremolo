import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { ago } from "../lib/format";
import { Problem } from "./Panel";

/** An AI model's note on the panel's log lines, always labelled as one. */
export function SummaryPanel({ dashboard, title, vars, rangeSeconds }: { dashboard: string; title: string; vars: Record<string, string>; rangeSeconds: number }) {
  const q = useQuery({
    queryKey: ["summary", dashboard, title, vars, rangeSeconds],
    queryFn: ({ signal }) => api.summary(dashboard, title, rangeSeconds, vars, signal),
    refetchInterval: (query) => (query.state.data?.status === "writing" || query.state.data?.updating ? 4_000 : 60_000),
  });
  if (q.error) return <Problem error={q.error} />;
  const r = q.data;
  if (!r || r.status === "writing") {
    return (
      <div role="status" className="space-y-2 py-1">
        <div className="h-5 w-2/3 animate-pulse rounded bg-panel-2" />
        <div className="h-4 w-full animate-pulse rounded bg-panel-2" />
        <p className="text-xs text-muted">{r ? "The AI is writing this. It can take a few minutes if the GPU was asleep." : "Loading…"}</p>
      </div>
    );
  }
  if (!r.note) {
    return (
      <p className="py-4 text-sm text-muted">
        {r.status === "empty" && "Nothing to summarize in this time range."}
        {r.status === "none" && "No summary yet. One is written when an editor opens this page."}
        {r.status === "failed" && `No summary: ${r.error}. It tries again in a couple of minutes.`}
      </p>
    );
  }
  const { headline, summary, points } = r.note;
  return (
    <div className="space-y-2 text-sm">
      {headline && <p className="text-base font-semibold text-fg">{headline}</p>}
      <div className="grid grid-cols-1 gap-x-8 gap-y-3 lg:grid-cols-2">
        <p className="min-w-0 max-w-prose [overflow-wrap:anywhere] leading-relaxed">{summary}</p>
        {points.length > 0 && (
          <ul aria-label="Worth knowing" className="min-w-0 max-w-prose list-disc space-y-1 pl-5 marker:text-muted">
            {points.map((p, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {p}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
        <Sparkles className="size-3.5" aria-hidden />
        Written by AI {ago(r.at)} ago from {r.partial ? `the newest ${r.lines}` : r.lines} log {r.lines === 1 ? "line" : "lines"}. It can be wrong.
        {r.updating && " Updating…"}
      </p>
    </div>
  );
}
