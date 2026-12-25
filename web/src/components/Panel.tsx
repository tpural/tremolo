import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Maximize2, Minimize2, ScrollText } from "lucide-react";
import { Link } from "react-router";
import { filterPart } from "../lib/logs";
import { lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import { api, type LogEntry, type Panel as PanelSpec } from "../lib/api";
import { builtins, emptyVars, fillLink, formatValue, legend, substitute } from "../lib/format";
import { useKeep, useMe } from "../lib/hooks";
import { PanelScopeContext, usePanelScope } from "../lib/panelScope";
import { refreshFor, RefreshContext, useRefresh } from "../lib/refresh";
import { step } from "../lib/time";
import { useSeen } from "../lib/visible";
import { ErrorBoundary } from "./ErrorBoundary";
import { HelpPopover } from "./HelpPopover";
import { ChangeNote, Sparkline } from "./StatExtras";
import { inkFor, StatusIcon, type Level } from "./Status";
import { ExpandedContext, ThemeContext } from "./theme";
import { Narrower } from "./ui";
import { LogBars, LogStats, LogTable } from "./LogPanels";
import { GraphPanel } from "./GraphPanel";
import { LogList } from "./LogList";
import { LivePanel } from "./LivePanel";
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

const TERMINAL_LINES = 500;

export function Panel({ dashboard = "", panel, vars, rangeSeconds }: Props) {
  const query = substitute(panel.query, { ...builtins(rangeSeconds), ...vars });
  const missing = emptyVars(panel.query, vars);
  // Widths are out of 12 on wide screens; tablets get two panels a row (index.css, .panel-grid).
  const span = { "--w": panel.width, "--wm": panel.width >= 7 ? 6 : 3 } as React.CSSProperties;
  // A guest's reads go through the dashboard, which runs only its panels' queries.
  const guest = useMe().data?.role === "guest";
  const scope = guest && dashboard ? { dashboard, vars, rangeSeconds } : undefined;
  return (
    <PanelScopeContext value={scope}>
      <RefreshContext value={refreshFor(rangeSeconds)}>
        {panel.type === "status" ? (
          <ErrorBoundary what={panel.title || "This check"} reset={query}>
            <StatusPanel panel={panel} vars={vars} rangeSeconds={rangeSeconds} style={span} />
          </ErrorBoundary>
        ) : (
          <Framed dashboard={dashboard} panel={panel} vars={vars} rangeSeconds={rangeSeconds} query={query} missing={missing} span={span} />
        )}
      </RefreshContext>
    </PanelScopeContext>
  );
}

/** Framed is a panel's box: its title, its help behind a (?) button, a button to fill the screen with it, and what it shows. */
function Framed({
  dashboard = "",
  panel,
  vars,
  rangeSeconds,
  query,
  missing,
  span,
}: Props & { query: string; missing: string[]; span: React.CSSProperties }) {
  const fromLogs = panel.source === "logs";
  const props = { panel, query, rangeSeconds };
  const [expanded, setExpanded] = useState(false);
  const box = useRef<HTMLElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  // Its place in the grid keeps its height while it's open, so the page doesn't jump.
  const [held, setHeld] = useState(0);
  useEffect(() => {
    if (!expanded) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
      // Tab goes round the panel's own controls, not the page hidden behind it.
      if (e.key !== "Tab" || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex='-1'])")];
      if (!all.length) return;
      const [first, last] = [all[0], all[all.length - 1]];
      const inside = box.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", close);
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    toggleButton.current?.focus();
    return () => {
      window.removeEventListener("keydown", close);
      html.style.overflow = before;
    };
  }, [expanded]);
  const flip = () => {
    if (!expanded) setHeld(box.current?.offsetHeight ?? 0);
    setExpanded(!expanded);
    // Back on the page, keyboard focus stays on the same button.
    if (expanded) requestAnimationFrame(() => toggleButton.current?.focus());
  };
  const Icon = expanded ? Minimize2 : Maximize2;
  // Panels well below the screen load when you scroll towards them.
  const seen = useSeen(box);
  // Panels built from log lines open those lines in Logs (not for guests, who don't get Logs).
  const keep = useKeep();
  const guest = useMe().data?.role === "guest";
  const fromLines = fromLogs || panel.type === "logs" || panel.type === "terminal";
  const logsTo = fromLines && !guest && missing.length === 0 ? keep(`/logs?q=${encodeURIComponent(filterPart(query))}`) : undefined;
  return (
    <>
      {expanded && (
        <>
          <section aria-hidden style={{ ...span, height: held }} />
          <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" onClick={() => setExpanded(false)} />
        </>
      )}
      <section
        ref={box}
        className={`group/panel flex min-w-0 flex-col rounded-xl border border-line bg-panel p-4 ${
          expanded ? "panel-expanded fixed inset-2 z-50 overflow-auto shadow-2xl md:inset-6 md:p-6" : ""
        }`}
        style={expanded ? undefined : span}
        role={expanded ? "dialog" : undefined}
        aria-modal={expanded || undefined}
        aria-label={expanded ? panel.title || "Panel" : undefined}
      >
        {panel.title && (
          <div className={`flex items-start gap-2 ${panel.help && expanded ? "" : "mb-2"}`}>
            <h3 className={`min-w-0 flex-1 truncate font-medium text-fg ${expanded ? "text-base" : "text-sm"}`} title={query}>
              {panel.title}
            </h3>
            {panel.help && !expanded && <HelpPopover text={panel.help} label={panel.title} />}
            {logsTo && !expanded && (
              <Link
                to={logsTo}
                className="-my-1 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
                aria-label={`Open the lines behind ${panel.title || "this panel"} in Logs`}
                title="Open in Logs"
                data-touch
              >
                <ScrollText className="size-3.5" />
              </Link>
            )}
            <button
              ref={toggleButton}
              type="button"
              onClick={flip}
              data-touch
              className="-my-1 -mr-1 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
              aria-label={expanded ? "Back to the dashboard" : `Fill the screen with ${panel.title || "this panel"}`}
              title={expanded ? "Back (Esc)" : "Fill the screen"}
            >
              <Icon className="size-3.5" />
            </button>
          </div>
        )}
        {/* Behind the (?) button on the dashboard; written out when the panel fills the screen, or has no title to sit by. */}
        {panel.help && (expanded || !panel.title) && <Help text={panel.help} full={expanded} />}
        <ExpandedContext.Provider value={expanded}>
          <ErrorBoundary what={panel.title ? `“${panel.title}”` : "This panel"} reset={query}>
          {!seen ? (
            <div className="h-40 rounded-lg bg-panel-2" aria-hidden />
          ) : missing.length > 0 ? (
            <p className="py-10 text-center text-xs text-muted">Pick a {missing.join(" and ")} above, or open one from a list on this page.</p>
          ) : (
            <>
              {fromLogs && panel.type === "timeseries" && <LogBars {...props} />}
              {fromLogs && panel.type === "stat" && <LogStats {...props} />}
              {fromLogs && panel.type === "table" && <LogTable {...props} />}
              {!fromLogs && panel.type === "timeseries" && <TimeSeriesPanel panel={panel} query={query} rangeSeconds={rangeSeconds} />}
              {!fromLogs && panel.type === "stat" && <StatPanel panel={panel} query={query} rangeSeconds={rangeSeconds} />}
              {!fromLogs && panel.type === "table" && <TablePanel panel={panel} query={query} />}
              {panel.type === "logs" && <LogsPanel query={query} rangeSeconds={rangeSeconds} link={panel.link} empty={panel.empty} />}
              {panel.type === "live" && <LivePanel dashboard={dashboard} panel={panel} vars={vars} />}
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
          </ErrorBoundary>
        </ExpandedContext.Provider>
      </section>
    </>
  );
}

/** Help is a panel's line of explanation. Past two lines it folds, with a button to read the rest. */
function Help({ text, full }: { text: string; full: boolean }) {
  const el = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const p = el.current;
    if (!p) return;
    const measure = () => setLong(p.scrollHeight > p.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(p);
    return () => ro.disconnect();
  }, [text]);
  const shown = open || full;
  return (
    <div className="mb-2 text-xs text-muted">
      <p ref={el} className={shown ? "" : "line-clamp-2"}>
        {text}
      </p>
      {(long || open) && !full && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-accent hover:underline">
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}

/** Problem says why a panel has nothing to show, with a way to try again. */
export function Problem({ error }: { error: unknown }) {
  const client = useQueryClient();
  return (
    <div role="status" className="flex flex-col items-center gap-1.5 py-6 text-center text-xs">
      <p className="max-w-prose break-words text-bad-ink">
        {error instanceof Error ? error.message : String(error)} <Narrower error={error} />
      </p>
      <button
        type="button"
        // Every failed query on the page, so one click mends a dashboard that lost its connection.
        onClick={() => client.refetchQueries({ type: "active", predicate: (q) => q.state.status === "error" })}
        className="rounded-md px-2 py-0.5 text-muted underline-offset-2 hover:bg-panel-2 hover:text-fg hover:underline"
      >
        Try again
      </button>
    </div>
  );
}

export function Empty({ text }: { text?: string }) {
  if (text) return <p className="py-6 text-center text-sm text-muted">{text}</p>;
  return <p className="py-10 text-center text-xs text-muted">No data</p>;
}

function TimeSeriesPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  const refresh = useRefresh();
  const theme = useContext(ThemeContext);
  const scope = usePanelScope();
  const st = step(rangeSeconds);
  const q = useQuery({
    queryKey: ["range", query, rangeSeconds],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000 / st) * st;
      return api.range(query, end - rangeSeconds, end, st, signal, scope);
    },
    refetchInterval: refresh,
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

/** statLevel is where a value sits against the panel's thresholds. */
function statLevel(v: number, panel: PanelSpec): Level | undefined {
  if (panel.bad != null && v >= panel.bad) return "bad";
  if (panel.warn != null && v >= panel.warn) return "warn";
  return undefined;
}

function statColor(v: number, panel: PanelSpec) {
  const level = statLevel(v, panel);
  return level ? inkFor(level) : "text-fg";
}

/** Crossed marks a value over a threshold with the level's icon, so it isn't colour alone. */
function Crossed({ v, panel, className }: { v: number; panel: PanelSpec; className?: string }) {
  const level = statLevel(v, panel);
  if (!level) return null;
  const limit = level === "bad" ? panel.bad! : panel.warn!;
  return <StatusIcon level={level} className={className} label={`At or above ${formatValue(limit, panel.unit)}`} />;
}

function StatPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  const refresh = useRefresh();
  const scope = usePanelScope();
  const q = useQuery({
    queryKey: ["instant", query],
    queryFn: ({ signal }) => api.instant(query, undefined, signal, scope),
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  // The same query at the start of the range: over $__range, the period just before it.
  const before = useQuery({
    queryKey: ["instant-before", query, rangeSeconds],
    queryFn: ({ signal }) => api.instant(query, Math.floor(Date.now() / 1000) - rangeSeconds, signal, scope),
    enabled: !!panel.compare,
    refetchInterval: refresh ? Math.max(refresh, 60_000) : false,
    placeholderData: (prev) => prev,
  });
  const st = step(rangeSeconds);
  const spark = useQuery({
    queryKey: ["range", query, rangeSeconds],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000 / st) * st;
      return api.range(query, end - rangeSeconds, end, st, signal, scope);
    },
    enabled: !!panel.spark,
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  const key = (m: Record<string, string>) => JSON.stringify(Object.entries(m).sort());
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-12 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <p className="text-3xl font-semibold text-muted">–</p>;
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      {q.data.slice(0, 6).map((s, i) => {
        const v = Number(s.value[1]);
        return (
          <div key={i}>
            <p className={`flex items-center gap-1.5 text-3xl font-semibold tabular-nums ${statColor(v, panel)}`}>
              <Crossed v={v} panel={panel} className="size-5" />
              {formatValue(v, panel.unit)}
            </p>
            {q.data.length > 1 && <p className="text-xs text-muted">{legend(panel.legend, s.metric)}</p>}
            {panel.compare && (
              <ChangeNote
                now={v}
                before={before.data ? Number(before.data.find((b) => key(b.metric) === key(s.metric))?.value[1] ?? 0) : undefined}
                unit={panel.unit}
                rangeSeconds={rangeSeconds}
                ago
              />
            )}
            {panel.spark && (
              <Sparkline
                values={(spark.data?.find((r) => key(r.metric) === key(s.metric))?.values ?? []).map(([, x]) => Number(x))}
                label={`${panel.title || "Value"} over the range`}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function TablePanel({ panel, query }: { panel: PanelSpec; query: string }) {
  const refresh = useRefresh();
  const scope = usePanelScope();
  const q = useQuery({
    queryKey: ["instant", query],
    queryFn: ({ signal }) => api.instant(query, undefined, signal, scope),
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-24 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={panel.empty} />;
  const rows = [...q.data].sort((a, b) => Number(b.value[1]) - Number(a.value[1]));
  return (
    <div className="max-h-80 overflow-auto" data-grow>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((s, i) => {
            const v = Number(s.value[1]);
            return (
              <tr key={i} className="border-b border-line last:border-0">
                <td className="w-full max-w-0 truncate py-1.5 pr-3" title={legend(panel.legend, s.metric)}>
                  {legend(panel.legend, s.metric)}
                </td>
                <td className={`py-1.5 text-right font-mono tabular-nums ${statColor(v, panel)}`}>
                  <span className="inline-flex items-center gap-1">
                    <Crossed v={v} panel={panel} className="size-3.5" />
                    {formatValue(v, panel.unit)}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LogsPanel({ query, rangeSeconds, link, empty }: { query: string; rangeSeconds: number; link?: string; empty?: string }) {
  const refresh = useRefresh();
  const keep = useKeep();
  const scope = usePanelScope();
  const q = useQuery({
    queryKey: ["logs", query, rangeSeconds],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      return api.logs(query, end - rangeSeconds, end, 200, signal, scope);
    },
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-40 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={empty} />;
  const open = (e: LogEntry) => {
    const to = link && fillLink(link, e);
    return to ? keep(to) : undefined;
  };
  return <LogList entries={q.data} maxHeight="20rem" actions={link ? { link: open } : {}} />;
}

function TerminalPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  const refresh = useRefresh();
  const scope = usePanelScope();
  const q = useQuery({
    queryKey: ["logs", query, rangeSeconds, TERMINAL_LINES],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      return api.logs(query, end - rangeSeconds, end, TERMINAL_LINES, signal, scope);
    },
    refetchInterval: refresh,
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
