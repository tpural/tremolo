import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { Pause, Play, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { freshness, usePaused } from "../lib/live";
import { btn } from "./ui";

/**
 * Refresh says how fresh the page is, refreshes it now, and pauses the
 * automatic refresh so a busy table holds still while it's read.
 */
export function Refresh() {
  const client = useQueryClient();
  const fetching = useIsFetching() > 0;
  const [paused, setPaused] = usePaused();
  const [last, setLast] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(
    () =>
      client.getQueryCache().subscribe((e) => {
        if (e.type === "updated" && e.action.type === "success") setLast(Date.now());
      }),
    [client],
  );
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);
  const when = freshness(last, Math.max(now, last));
  return (
    <div className="flex items-center rounded-md border border-line-strong/60 bg-panel" role="group" aria-label="Refresh">
      <button
        type="button"
        onClick={() => client.refetchQueries({ type: "active" })}
        className={`${btn.base} ${btn.quiet} h-[30px] rounded-r-none px-2`}
        title={`Updated ${when}. Refresh now`}
        aria-label={`Refresh now (updated ${when})`}
      >
        <RefreshCw className={`size-4 ${fetching ? "motion-safe:animate-spin" : ""}`} />
        <span className={`hidden text-xs font-normal lg:inline ${paused ? "text-warn-ink" : ""}`}>{paused ? "Paused" : when}</span>
      </button>
      <button
        type="button"
        onClick={() => setPaused(!paused)}
        aria-pressed={paused}
        className={`${btn.base} ${btn.icon} h-[30px] w-[30px] rounded-l-none border-l border-line ${paused ? "bg-warn/12 text-warn-ink" : btn.quiet}`}
        title={paused ? "Auto-refresh is paused. Resume" : "Pause auto-refresh"}
        aria-label={paused ? "Resume auto-refresh" : "Pause auto-refresh"}
      >
        {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
      </button>
    </div>
  );
}
