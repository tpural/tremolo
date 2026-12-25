import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Copy, TriangleAlert } from "lucide-react";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api, type Column, type LogEntry, type Panel as PanelSpec } from "../lib/api";
import { countryName } from "../lib/countries";
import { agoWords, fillLink, formatValue, visible } from "../lib/format";
import { useKeep } from "../lib/hooks";
import { nextSort, numeric, sortRows, type Sort } from "../lib/tables";
import { usePanelScope } from "../lib/panelScope";
import { useRefresh } from "../lib/refresh";
import { bucket, perBucket, RANGES, lastWords } from "../lib/time";
import { Empty, Problem } from "./Panel";
import { ThemeContext } from "./theme";
import { TimeChart } from "./TimeChart";
import { StatusIcon, type Level } from "./Status";
import { ChangeNote } from "./StatExtras";
import { badgeTone } from "./ui";

const LEVELS = new Set<string>(["bad", "warn", "good", "info", "sleep", "unknown"]);

/** toneOf is a badge or tag value's level from its column's tones, if it names a known one. */
export function toneOf(c: Column, v: string): Level | undefined {
  const t = c.tones?.[v];
  return t && LEVELS.has(t) ? (t as Level) : undefined;
}

/** Chip is one badge or tag: in its tone's colour with its icon (so never colour alone), highlighted, or plain. */
function Chip({ column: c, value: v, wrap = false }: { column: Column; value: string; wrap?: boolean }) {
  const level = toneOf(c, v);
  const look = level ? badgeTone[level] : c.highlight?.includes(v) ? badgeTone.warn : badgeTone.neutral;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-control ${wrap ? "" : "whitespace-nowrap"} px-1.5 py-0.5 text-xs font-medium ${look}`}
    >
      {level && <StatusIcon level={level} label="" className="size-3" />}
      {visible(v)}
    </span>
  );
}

/** Panels whose numbers, rows and bars come from a LogsQL query. Field values are only ever shown as text. */

interface Props {
  panel: PanelSpec;
  query: string;
  rangeSeconds: number;
}

const ROWS = 200;

/** useRows reads a query's rows over the range, or with `earlier` the same length of time just before it. */
function useRows(query: string, rangeSeconds: number, limit: number, earlier = false, enabled = true) {
  const scope = usePanelScope();
  const refresh = useRefresh();
  return useQuery({
    queryKey: ["rows", query, rangeSeconds, limit, earlier],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000) - (earlier ? rangeSeconds : 0);
      return api.rows(query, end - rangeSeconds, end, limit, signal, scope);
    },
    enabled,
    // The period before changes slowly: once a minute is plenty.
    refetchInterval: earlier && refresh ? Math.max(refresh, 60_000) : refresh,
    placeholderData: (prev) => prev,
  });
}

/** useCountries looks up every address the country columns show, in one request. */
function useCountries(columns: Column[], rows: LogEntry[]): Record<string, string> | undefined {
  const fields = columns.filter((c) => c.format === "country").map((c) => c.field);
  const ips = [...new Set(rows.flatMap((r) => fields.map((f) => r[f]).filter(Boolean)))].sort();
  const q = useQuery({
    queryKey: ["geo", ips],
    queryFn: ({ signal }) => api.countries(ips, signal),
    enabled: ips.length > 0,
    staleTime: Infinity,
    placeholderData: (prev) => prev,
  });
  return q.error ? {} : q.data;
}

const isNumber = numeric;

function tone(c: Column, v: string | undefined) {
  const n = Number(v);
  if (c.bad != null && n >= c.bad) return "text-bad";
  if (c.warn != null && n >= c.warn) return "text-warn-ink";
  return "";
}

function localTime(iso: string) {
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

/** TAG_SEP splits a tags value: the list separator the dashboards' queries write. */
export const TAG_SEP = " \u00b7 ";

/** Value draws one field of a row as its column says. `max`, for a bar, is the column's largest value. */
export function Value({ column: c, row, countries, max }: { column: Column; row: LogEntry; countries?: Record<string, string>; max?: number }) {
  const v = row[c.field];
  if (v === undefined || v === "") return <span className="text-muted">–</span>;
  if (c.format === "tags") {
    return (
      <span className="inline-flex flex-wrap gap-1">
        {v.split(TAG_SEP).filter(Boolean).map((t, i) => (
          <Chip key={i} column={c} value={t} />
        ))}
      </span>
    );
  }
  if (c.format === "bar") {
    const n = Number(v);
    if (Number.isNaN(n)) return <>{visible(v)}</>;
    // The number carries the value; the bar only compares it with the rest of the column.
    const share = max && max > 0 ? Math.max(0.02, Math.min(1, n / max)) : 0;
    return (
      <span className="inline-flex items-center gap-2">
        {max ? (
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-panel-2" aria-hidden>
            <span className="block h-full rounded-full bg-accent/70" style={{ width: `${share * 100}%` }} />
          </span>
        ) : null}
        <span>{formatValue(n, "short")}</span>
      </span>
    );
  }
  if (c.format === "country") return <>{countries ? countryName(countries[v] ?? "") : "…"}</>;
  if (c.format === "badge") {
    // Highlighted values are the ones to notice ("Got in", "Human"): amber, never the link colour.
    // A tone puts the value on the status scale instead ("Right" good, "Wrong" bad).
    return <Chip column={c} value={v} wrap={v.length >= 24} />;
  }
  if (c.format === "time") {
    if (Number.isNaN(Date.parse(v)) || Date.parse(v) <= 0) return <span className="text-muted">–</span>;
    return (
      <time dateTime={v} title={new Date(v).toLocaleString()}>
        <span className="whitespace-nowrap">{localTime(v)}</span> <span className="whitespace-nowrap text-xs font-normal text-muted">{agoWords(v)}</span>
      </time>
    );
  }
  if (isNumber(c)) return <>{Number.isNaN(Number(v)) ? v : formatValue(Number(v), c.format)}</>;
  return <>{visible(v)}</>;
}

/** CopyIcon is a small button that copies text, and says so. */
function CopyIcon({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const Icon = done ? Check : Copy;
  return (
    <button
      type="button"
      aria-label={done ? "Copied" : label}
      title={done ? "Copied" : label}
      onClick={() =>
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        })
      }
      className="ml-1 inline-flex size-6 items-center justify-center rounded-md align-middle text-muted hover:bg-panel-2 hover:text-fg"
    >
      <Icon className="size-3.5" />
    </button>
  );
}

/** LogStats shows the fields of a query's first row as numbers side by side. */
export function LogStats({ panel, query, rangeSeconds }: Props) {
  const columns = panel.columns ?? [];
  const q = useRows(query, rangeSeconds, 1);
  const before = useRows(query, rangeSeconds, 1, true, !!panel.compare);
  const row = q.data?.[0] ?? {};
  const prev = before.data?.[0];
  const countries = useCountries(columns, [row]);
  const range = RANGES.find((r) => r.seconds === rangeSeconds);
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-14 animate-pulse rounded-lg bg-panel-2" />;
  return (
    <>
      <dl
        className={`grid grid-cols-2 gap-x-5 gap-y-4 ${columns.every(isNumber) ? "sm:grid-cols-[repeat(auto-fit,minmax(5rem,1fr))]" : "sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))]"}`}
      >
        {columns.map((c, i) => (
          <div key={i} className="flex min-w-0 flex-col">
            <dt className="text-xs text-muted">{c.title}</dt>
            <dd className={`min-w-0 break-words font-semibold ${isNumber(c) ? "text-2xl" : "pt-1 text-sm leading-6"} ${tone(c, row[c.field])}`}>
              <Value column={c} row={row} countries={countries} />
              {tone(c, row[c.field]) && <TriangleAlert className="ml-1.5 inline size-4 align-baseline" aria-label="needs a look" />}
              {panel.compare && isNumber(c) && row[c.field] !== undefined && (
                <ChangeNote
                  now={Number(row[c.field])}
                  before={prev ? Number(prev[c.field] ?? 0) : undefined}
                  unit={c.format}
                  rangeSeconds={rangeSeconds}
                />
              )}
            </dd>
          </div>
        ))}
      </dl>
      {range && <p className="mt-3 text-xs text-muted">Counted over the {lastWords(range.label)}</p>}
    </>
  );
}

/** cappedWords says a table shows only its first rows, and of how many when that's known. */
export function cappedWords(shown: number, total: number): string {
  const rest = "Narrow the time range or the query to see the rest; sorting only reorders these.";
  return Number.isFinite(total) && total > shown ? `Showing the first ${shown} of ${formatValue(total, "short")}. ${rest}` : `Showing only the first ${shown}. ${rest}`;
}

/** LogTable is a row per result of a query, with named columns. On phones each row stacks. */
export function LogTable({ panel, query, rangeSeconds }: Props) {
  const keep = useKeep();
  const columns = panel.columns ?? [];
  const q = useRows(query, rangeSeconds, ROWS);
  // Past the cap, how many there are in all (a guest may not run this extra query: then it's just "the first").
  const capped = (q.data?.length ?? 0) >= ROWS;
  const all = useRows(`${query} | stats count() rows`, rangeSeconds, 1, false, capped);
  const total = Number(all.data?.[0]?.rows);
  const countries = useCountries(columns, q.data ?? []);
  // Rows come in the query's order until a heading is clicked.
  const [sort, setSort] = useState<Sort | null>(null);
  const rows = useMemo(() => {
    const c = sort && columns[sort.column];
    if (!q.data || !c) return q.data ?? [];
    return sortRows(q.data, c, sort.dir, countries ? (v) => countryName(countries[v] ?? "") : undefined);
  }, [q.data, sort, columns, countries]);
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-24 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.length) return <Empty text={panel.empty} />;
  const largest = (c: Column) => Math.max(0, ...q.data!.map((r) => Number(r[c.field])).filter((n) => !Number.isNaN(n)));
  const maxes = columns.map((c) => (c.format === "bar" ? largest(c) : undefined));
  const cell = (c: Column, row: LogEntry, n: number): ReactNode => {
    const value = <Value column={c} row={row} countries={countries} max={maxes[n]} />;
    const to = c.link && row[c.field] ? fillLink(c.link, row) : undefined;
    if (!to) return value;
    return (
      <Link to={keep(to)} className="font-medium text-accent hover:underline">
        {value}
      </Link>
    );
  };
  return (
    <div className="max-h-[32rem] overflow-auto" data-grow>
      {capped && <p className="pb-2 text-xs text-muted">{cappedWords(ROWS, total)}</p>}
      <table className="w-full text-sm max-md:block">
        <thead className="sticky top-0 z-[1] bg-panel max-md:sr-only">
          <tr className="border-b border-line text-left text-xs text-muted">
            {columns.map((c, i) => (
              <th
                key={i}
                scope="col"
                aria-sort={sort?.column === i ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                className={`py-1.5 pr-4 font-medium last:pr-0 ${isNumber(c) ? "text-right" : ""}`}
              >
                <button
                  type="button"
                  onClick={() => setSort(nextSort(sort, i, c))}
                  title={sort?.column === i ? "Click to sort the other way, or back to the query's order" : `Sort by ${c.title.toLowerCase()}`}
                  className={`group/sort inline-flex items-center gap-0.5 rounded hover:text-fg ${sort?.column === i ? "text-fg" : ""}`}
                >
                  {c.title}
                  {sort?.column === i ? (
                    sort.dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />
                  ) : (
                    <ArrowDown className="size-3 opacity-0 group-hover/sort:opacity-40" aria-hidden />
                  )}
                </button>
                {c.copy && <CopyIcon label={`Copy every ${c.title.toLowerCase()}`} text={[...new Set(q.data.map((r) => r[c.field]).filter(Boolean))].join("\n")} />}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-line last:border-0 hover:bg-panel-2/70 max-md:flex max-md:flex-wrap max-md:gap-x-4 max-md:gap-y-0.5 max-md:py-2.5">
              {columns.map((c, n) => (
                <td
                  key={n}
                  className={`break-words align-top md:py-2 md:pr-4 md:last:pr-0 ${isNumber(c) ? "tabular-nums md:text-right" : ""} ${row[c.field] ? "" : "max-md:hidden"} ${tone(c, row[c.field])}`}
                >
                  {n > 0 && <span className="text-xs text-muted md:hidden">{c.title} </span>}
                  {c.copy ? <span className="font-mono text-xs break-all">{cell(c, row, n)}</span> : cell(c, row, n)}
                  {c.copy && row[c.field] && <CopyIcon label={`Copy ${c.title.toLowerCase()}`} text={row[c.field]} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** LogBars counts a query's lines over time, as bars. */
export function LogBars({ panel, query, rangeSeconds }: Props) {
  const theme = useContext(ThemeContext);
  const size = bucket(rangeSeconds);
  const scope = usePanelScope();
  const refresh = useRefresh();
  const q = useQuery({
    queryKey: ["bars", query, rangeSeconds],
    queryFn: async ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      // The first bar is cut short by the range, so that the total is the range's.
      const first = Math.floor((end - rangeSeconds) / size) * size;
      const counts = new Map((await api.hits(query, end - rangeSeconds, end, size, signal, scope)).map((h) => [h.t, h.n]));
      const starts = Array.from({ length: Math.floor((end - first) / size) + 1 }, (_, i) => first + i * size);
      return { starts, values: starts.map((t) => counts.get(t) ?? 0) };
    },
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-40 animate-pulse rounded-lg bg-panel-2" />;
  const { starts, values } = q.data;
  const total = values.reduce((a, b) => a + b, 0);
  if (!total) return <Empty text={panel.empty} />;
  return (
    <div role="img" aria-label={`${panel.title}, ${perBucket(size)}: ${total.toLocaleString()} in total, at most ${Math.max(...values).toLocaleString()}`}>
      <p className="mb-1 text-xs text-muted">
        {total.toLocaleString()} in total, shown {perBucket(size)}
      </p>
      <TimeChart
        times={starts.map((t) => t + size / 2)}
        series={[{ label: panel.legend ?? panel.title, values: values.map((v) => v || null) }]}
        unit={panel.unit}
        theme={theme}
        height={160}
        bars={size}
        window={[starts[0], starts[starts.length - 1] + size]}
      />
    </div>
  );
}
