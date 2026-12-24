import { useQueries } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import type { CSSProperties } from "react";
import { Link, useLocation } from "react-router";
import { api, type Check, type Panel as PanelSpec, type PanelScope } from "../lib/api";
import { agoWords, builtins, outOfBounds, substitute } from "../lib/format";
import { useKeep } from "../lib/hooks";
import { usePanelScope } from "../lib/panelScope";
import { callout, message } from "./ui";

const LINES = 500;

interface Result {
  value: number;
  /** The newest matching line, for checks on logs. */
  latest?: { time?: string; text?: string };
}

async function run(check: Check, query: string, rangeSeconds: number, signal: AbortSignal, scope?: PanelScope): Promise<Result> {
  if (check.source !== "logs") {
    const v = Number((await api.instant(query, undefined, signal, scope))[0]?.value[1] ?? 0);
    return { value: Number.isNaN(v) ? 0 : v };
  }
  const end = Math.floor(Date.now() / 1000);
  const lines = await api.logs(query, end - rangeSeconds, end, LINES, signal, scope);
  return { value: lines.length, latest: lines[0] && { time: lines[0]._time, text: lines[0]._msg } };
}

/** useChecks runs a status panel's checks and sorts them into problems, failures and fine.
 * Home runs the same checks as the dashboard, with the same query keys, so they share a cache. */
export function useChecks(checks: Check[], vars: Record<string, string>, rangeSeconds: number, scope?: PanelScope) {
  const results = useQueries({
    queries: checks.map((c) => {
      const query = substitute(c.query, { ...builtins(rangeSeconds), ...vars });
      return {
        queryKey: ["check", c.source, query, rangeSeconds],
        queryFn: ({ signal }: { signal: AbortSignal }) => run(c, query, rangeSeconds, signal, scope),
        refetchInterval: 30_000,
      };
    }),
  });
  const all = checks.map((check, i) => ({ check, result: results[i] }));
  return {
    problems: all.filter((x) => !x.result.error && x.result.data && outOfBounds(x.result.data.value, x.check)),
    failed: all.filter((x) => x.result.error),
    fine: all.filter((x) => !x.result.error && x.result.data && !outOfBounds(x.result.data.value, x.check)),
    loading: all.some((x) => x.result.isPending),
  };
}

/** StatusPanel says what's wrong, loudly, or in one quiet line that nothing is. */
export function StatusPanel({ panel, vars, rangeSeconds, style }: { panel: PanelSpec; vars: Record<string, string>; rangeSeconds: number; style: CSSProperties }) {
  const scope = usePanelScope();
  const { problems, failed, fine, loading } = useChecks(panel.checks ?? [], vars, rangeSeconds, scope);
  return (
    <section className="min-w-0 space-y-3" style={style} aria-label={panel.title || "Status"} aria-live="polite">
      {problems.map(({ check, result }) => {
        const warn = check.level === "warn";
        const { value, latest } = result.data!;
        const Icon = warn ? TriangleAlert : CircleAlert;
        return (
          <div key={check.title} className={`${callout.base} ${warn ? callout.warn : callout.bad} flex items-start gap-3`}>
            <Icon className={`mt-0.5 size-5 shrink-0 ${warn ? "text-warn-ink" : "text-bad"}`} aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <p className={`font-semibold ${warn ? "text-warn-ink" : "text-bad"}`}>{check.title}</p>
              <p className="mt-0.5">{check.problem.replaceAll("{value}", value >= LINES && check.source === "logs" ? `${LINES}+` : value.toLocaleString())}</p>
              {latest?.text && (
                <p className="mt-1 break-words text-muted">
                  Latest, {agoWords(latest.time)}: <span className="font-mono text-xs">{latest.text}</span>
                </p>
              )}
              {check.link && <More link={check.link} />}
            </div>
          </div>
        );
      })}
      {failed.map(({ check, result }) => (
        <p key={check.title} className={`${callout.base} ${callout.warn} text-sm text-warn-ink`}>
          Couldn't check “{check.title}”: {message(result.error)}
        </p>
      ))}
      {loading ? (
        <p className="text-sm text-muted">Checking…</p>
      ) : (
        fine.length > 0 && (
          <p className="flex items-start gap-2 text-sm text-muted">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-good-ink" aria-hidden />
            <span>
              {problems.length + failed.length === 0 ? <span className="font-medium text-fg">All well: </span> : "Fine: "}
              {fine.map((x) => x.check.ok ?? x.check.title).join(" · ")}
            </span>
          </p>
        )
      )}
    </section>
  );
}

function More({ link }: { link: string }) {
  const keep = useKeep();
  const { search } = useLocation();
  // A link to a section stays on this page with everything in its address.
  const to = link.startsWith("#") ? { search, hash: link } : keep(link);
  return (
    <Link to={to} className="mt-1 inline-block font-medium text-accent hover:underline">
      Show details
    </Link>
  );
}
