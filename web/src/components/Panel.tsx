import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useContext } from "react";
import { useSearchParams } from "react-router";
import { api, type LogEntry, type Panel as PanelSpec } from "../lib/api";
import { builtins, emptyVars, fillLink, formatValue, legend, substitute } from "../lib/format";
import { step, withRange } from "../lib/time";
import { ThemeContext } from "./theme";
import { Narrower } from "./ui";
import { LogBars, LogStats, LogTable } from "./LogPanels";
import { GraphPanel } from "./GraphPanel";
import { LogList } from "./LogList";
import { SummaryPanel } from "./SummaryPanel";
import { StatusPanel } from "./StatusPanel";
import { TerminalView } from "./TerminalView";
import { TimeChart } from "./TimeChart";

interface Props {
  /** The dashboard's ID, for panels the server fills in. */
  dashboard?: string;
  panel: PanelSpec;
  vars: Record<string, string>;
  rangeSeconds: number;
}

// The map's shapes load only where there's a map.
const CountriesPanel = lazy(() => import("./CountriesPanel"));

const REFRESH = 30_000;
const TERMINAL_LINES = 500;

export function Panel({ dashboard = "", panel, vars, rangeSeconds }: Props) {
  const query = substitute(panel.query, { ...builtins(rangeSeconds), ...vars });
  const missing = emptyVars(panel.query, vars);
  const span = { gridColumn: `span ${panel.width} / span ${panel.width}` };
  if (panel.type === "status") return <StatusPanel panel={panel} vars={vars} rangeSeconds={rangeSeconds} style={span} />;
  const fromLogs = panel.source === "logs";
  const props = { panel, query, rangeSeconds };
  return (
    <section
      className="flex min-w-0 flex-col rounded-xl border border-line bg-panel p-4"
      style={span}
    >
      {panel.title && (
        <h3 className={`${panel.help ? "" : "mb-2"} truncate text-sm font-medium text-muted`} title={query}>
          {panel.title}
        </h3>
      )}
      {panel.help && <p className="mb-2 text-xs text-muted">{panel.help}</p>}
      {missing.length > 0 ? (
        <p className="py-10 text-center text-xs text-muted">Pick a {missing.join(" and ")} above, or open one from a list on this page.</p>
      ) : (
        <>
          {fromLogs && panel.type === "timeseries" && <LogBars {...props} />}
          {fromLogs && panel.type === "stat" && <LogStats {...props} />}
          {fromLogs && panel.type === "table" && <LogTable {...props} />}
          {!fromLogs && panel.type === "timeseries" && <TimeSeriesPanel panel={panel} query={query} rangeSeconds={rangeSeconds} />}
          {!fromLogs && panel.type === "stat" && <StatPanel panel={panel} query={query} />}
          {!fromLogs && panel.type === "table" && <TablePanel panel={panel} query={query} />}
          {panel.type === "logs" && <LogsPanel query={query} rangeSeconds={rangeSeconds} link={panel.link} empty={panel.empty} />}
          {panel.type === "summary" && <SummaryPanel dashboard={dashboard} title={panel.title} vars={vars} rangeSeconds={rangeSeconds} />}
          {panel.type === "countries" && (
            <Suspense fallback={<div className="h-72 animate-pulse rounded-lg bg-panel-2" />}>
              <CountriesPanel panel={panel} query={query} rangeSeconds={rangeSeconds} />
            </Suspense>
          )}
          {panel.type === "graph" && <GraphPanel panel={panel} query={query} rangeSeconds={rangeSeconds} />}
          {panel.type === "terminal" && <TerminalPanel panel={panel} query={query} rangeSeconds={rangeSeconds} />}
        </>
      )}
    </section>
  );
}

export function Problem({ error }: { error: unknown }) {
  return (
    <p className="py-6 text-center text-xs text-bad">
      {error instanceof Error ? error.message : String(error)} <Narrower error={error} />
    </p>
  );
}

export function Empty({ text }: { text?: string }) {
  if (text) return <p className="py-6 text-center text-sm text-muted">{text}</p>;
  return <p className="py-10 text-center text-xs text-muted">No data</p>;
}

function TimeSeriesPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  const theme = useContext(ThemeContext);
  const st = step(rangeSeconds);
  const q = useQuery({
    queryKey: ["range", query, rangeSeconds],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000 / st) * st;
      return api.range(query, end - rangeSeconds, end, st, signal);
    },
    refetchInterval: REFRESH,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-[220px] animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={panel.empty} />;
  const end = Math.floor(Date.now() / 1000 / st) * st;
  // Align every series on one time axis.
  const times = [...new Set(q.data.flatMap((s) => s.values.map(([t]) => t)))].sort((a, b) => a - b);
  const index = new Map(times.map((t, i) => [t, i]));
  const series = q.data.slice(0, 30).map((s) => {
    const values: (number | null)[] = new Array(times.length).fill(null);
    for (const [t, v] of s.values) values[index.get(t)!] = Number(v);
    return { label: legend(panel.legend, s.metric), values };
  });
  return (
    <TimeChart times={times} series={series} unit={panel.unit} stack={panel.stack} theme={theme} window={[end - rangeSeconds, end]} />
  );
}

function statColor(v: number, panel: PanelSpec) {
  if (panel.bad != null && v >= panel.bad) return "text-bad";
  if (panel.warn != null && v >= panel.warn) return "text-warn";
  return "text-fg";
}

function StatPanel({ panel, query }: { panel: PanelSpec; query: string }) {
  const q = useQuery({
    queryKey: ["instant", query],
    queryFn: ({ signal }) => api.instant(query, undefined, signal),
    refetchInterval: REFRESH,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-12 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <p className="text-3xl font-semibold text-muted">–</p>;
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      {q.data.slice(0, 6).map((s, i) => {
        const v = Number(s.value[1]);
        return (
          <div key={i}>
            <p className={`text-3xl font-semibold tabular-nums ${statColor(v, panel)}`}>{formatValue(v, panel.unit)}</p>
            {q.data.length > 1 && <p className="text-xs text-muted">{legend(panel.legend, s.metric)}</p>}
          </div>
        );
      })}
    </div>
  );
}

function TablePanel({ panel, query }: { panel: PanelSpec; query: string }) {
  const q = useQuery({
    queryKey: ["instant", query],
    queryFn: ({ signal }) => api.instant(query, undefined, signal),
    refetchInterval: REFRESH,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-24 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={panel.empty} />;
  const rows = [...q.data].sort((a, b) => Number(b.value[1]) - Number(a.value[1]));
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <tbody>
          {rows.map((s, i) => {
            const v = Number(s.value[1]);
            return (
              <tr key={i} className="border-b border-line last:border-0">
                <td className="max-w-0 truncate py-1.5 pr-3" title={legend(panel.legend, s.metric)}>
                  {legend(panel.legend, s.metric)}
                </td>
                <td className={`py-1.5 text-right font-mono tabular-nums ${statColor(v, panel)}`}>{formatValue(v, panel.unit)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LogsPanel({ query, rangeSeconds, link, empty }: { query: string; rangeSeconds: number; link?: string; empty?: string }) {
  const [params] = useSearchParams();
  const q = useQuery({
    queryKey: ["logs", query, rangeSeconds],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      return api.logs(query, end - rangeSeconds, end, 200, signal);
    },
    refetchInterval: REFRESH,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-40 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={empty} />;
  const open = (e: LogEntry) => {
    const to = link && fillLink(link, e);
    return to ? withRange(to, params.get("range")) : undefined;
  };
  return <LogList entries={q.data} maxHeight="20rem" actions={link ? { link: open } : {}} />;
}

function TerminalPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  const q = useQuery({
    queryKey: ["logs", query, rangeSeconds, TERMINAL_LINES],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      return api.logs(query, end - rangeSeconds, end, TERMINAL_LINES, signal);
    },
    refetchInterval: REFRESH,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-40 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={panel.empty} />;
  return (
    <TerminalView
      entries={q.data}
      fields={panel.terminal ?? { prompt: "prompt", command: "line", output: "output" }}
      label={panel.title || "Terminal"}
      limit={TERMINAL_LINES}
    />
  );
}
