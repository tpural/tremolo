import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { api, type Panel as PanelSpec } from "../lib/api";
import { bins, byCountry, type Address, type Country } from "../lib/countries";
import { fillLink, formatValue } from "../lib/format";
import { useKeep } from "../lib/hooks";
import { usePanelScope } from "../lib/panelScope";
import world from "../lib/world.json";
import { Empty, Problem } from "./Panel";
import { useRefresh } from "../lib/refresh";

const ROWS = 2000; // the most a log query returns
const SHOWN = 50; // addresses listed under a country
const PLACES = Object.entries(world.countries as Record<string, { d?: string; x?: number; y?: number }>);

/** One hue, from near the panel's own color to the accent, so more stands out in both themes. */
const shade = (step: number, steps: number) =>
  `color-mix(in oklab, var(--accent) ${steps === 1 ? 70 : Math.round(25 + (75 * step) / (steps - 1))}%, var(--panel-2))`;

/** What one log line is, from the panel's legend, e.g. "connections". */
const linesOf = (n: number, legend = "lines") => plural(n, legend.replace(/s$/, ""), legend);

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export default function CountriesPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  // At least a minute: what these show changes when the Dagster jobs run, every few minutes.
  const refresh = useRefresh(60_000);
  const field = panel.field ?? "";
  const scope = usePanelScope();
  const q = useQuery({
    queryKey: ["countries", query, field, rangeSeconds],
    queryFn: async ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      const rows = await api.logs(
        `${query} | stats by (${field}) count() hits | sort by (hits desc) | limit ${ROWS}`,
        end - rangeSeconds,
        end,
        ROWS,
        signal,
        scope,
      );
      const addresses: Address[] = rows.filter((r) => r[field]).map((r) => ({ ip: r[field], hits: Number(r.hits) }));
      const codes = addresses.length ? await api.countries(addresses.map((a) => a.ip), signal) : {};
      return { total: addresses.length, countries: byCountry(addresses, codes) };
    },
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  const [over, setOver] = useState<{ code: string; x: number; y: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const known = useMemo(() => new Map((q.data?.countries ?? []).filter((c) => c.code).map((c) => [c.code, c])), [q.data]);
  const steps = bins(Math.max(1, ...[...known.values()].map((c) => c.addresses.length)));
  const fill = (c: Country) => shade(steps.findIndex((top) => c.addresses.length <= top), steps.length);

  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-72 animate-pulse rounded-lg bg-panel-2" />;
  if (!q.data.total) return <Empty text={panel.empty} />;
  const { total, countries } = q.data;
  const hovered = over && known.get(over.code);
  const most = Math.max(...countries.map((c) => c.addresses.length));

  return (
    <div className="space-y-3">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
        <div className="min-w-0">
          <div className="relative" onPointerLeave={() => setOver(null)}>
            <svg
              viewBox={`0 0 ${world.width} ${world.height}`}
              className="block h-auto w-full"
              role="img"
              aria-label={`World map of ${plural(total, "address", "addresses")} in ${plural(known.size, "country", "countries")}. The list has every value.`}
              onPointerMove={(e) => {
                const code = (e.target as Element).getAttribute("data-code");
                const box = e.currentTarget.getBoundingClientRect();
                setOver(code && known.has(code) ? { code, x: e.clientX - box.left, y: e.clientY - box.top } : null);
              }}
              onClick={(e) => {
                const code = (e.target as Element).getAttribute("data-code");
                if (code && known.has(code)) setOpen(code);
              }}
            >
              {PLACES.map(([code, p]) => {
                const c = known.get(code);
                if (!p.d) return null;
                return (
                  <path
                    key={code}
                    d={p.d}
                    data-code={code}
                    strokeWidth={over?.code === code ? 1.5 : 0.6}
                    style={{ fill: c ? fill(c) : "var(--panel-2)", stroke: over?.code === code ? "var(--text)" : "var(--border)" }}
                    className={c ? "cursor-pointer" : undefined}
                  />
                );
              })}
              {/* Places too small to have a shape, only when there's something there. */}
              {PLACES.map(([code, p]) => {
                const c = known.get(code);
                if (p.d || !c || p.x == null) return null;
                return (
                  <circle
                    key={code}
                    cx={p.x}
                    cy={p.y}
                    r={6}
                    data-code={code}
                    strokeWidth={2}
                    style={{ fill: fill(c), stroke: over?.code === code ? "var(--text)" : "var(--panel)" }}
                    className="cursor-pointer"
                  />
                );
              })}
            </svg>
            {over && hovered && (
              <div
                className="pointer-events-none absolute z-10 w-max rounded-lg border border-line bg-panel px-3 py-2 text-xs shadow-lg"
                style={{ left: over.x, top: over.y, transform: `translate(${over.x > 320 ? "calc(-100% - 12px)" : "12px"}, 12px)` }}
              >
                <p className="text-sm font-semibold">{plural(hovered.addresses.length, "address", "addresses")}</p>
                <p className="text-muted">{hovered.name}</p>
                <p className="text-muted">{linesOf(hovered.hits, panel.legend)}</p>
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span>Addresses</span>
            {steps.map((top, i) => {
              const low = i ? steps[i - 1] + 1 : 1;
              return (
                <span key={top} className="inline-flex items-center gap-1 tabular-nums">
                  <span className="size-3 rounded-sm" style={{ background: shade(i, steps.length) }} />
                  {low === top ? top : `${low}–${top}`}
                </span>
              );
            })}
          </div>
        </div>
        <ul className="max-h-96 min-w-0 overflow-auto text-sm" aria-label="Addresses by country" data-grow>
          {countries.map((c) => (
            <Row key={c.code} c={c} most={most} field={field} legend={panel.legend} link={panel.link} open={open === c.code} toggle={() => setOpen(open === c.code ? null : c.code)} />
          ))}
        </ul>
      </div>
      <p className="text-xs text-muted">
        {total >= ROWS ? `The ${ROWS.toLocaleString()} busiest addresses` : plural(total, "address", "addresses")}, by where each is registered. VPNs
        and rented servers count where they are, not where the person is.{" "}
        <a href="https://db-ip.com" target="_blank" rel="noreferrer" className="underline hover:text-fg">
          IP Geolocation by DB-IP
        </a>
      </p>
    </div>
  );
}

function Row({ c, most, field, legend, link, open, toggle }: { c: Country; most: number; field: string; legend?: string; link?: string; open: boolean; toggle: () => void }) {
  const keep = useKeep();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li className="border-b border-line last:border-0">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 py-1.5 pr-1 text-left hover:bg-panel-2/70">
        <Chevron className="size-3.5 shrink-0 text-muted" />
        <span className="w-32 shrink-0 truncate" title={c.name}>
          {c.name}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={`block h-2 rounded-r ${c.code ? "bg-accent" : "bg-muted/50"}`}
            style={{ width: `${Math.max(2, (c.addresses.length / most) * 100)}%` }}
          />
        </span>
        <span className="w-10 shrink-0 text-right font-mono tabular-nums">{formatValue(c.addresses.length)}</span>
      </button>
      {open && (
        <ul className="mb-2 ml-5 space-y-0.5 font-mono text-xs">
          {c.addresses.slice(0, SHOWN).map((a) => {
            const to = link && fillLink(link, { [field]: a.ip });
            return (
              <li key={a.ip} className="flex items-center justify-between gap-2 pr-1">
                {to ? (
                  <Link to={keep(to)} className="truncate text-accent hover:underline">
                    {a.ip}
                  </Link>
                ) : (
                  <span className="truncate">{a.ip}</span>
                )}
                <span className="shrink-0 text-muted tabular-nums">{linesOf(a.hits, legend)}</span>
              </li>
            );
          })}
          {c.addresses.length > SHOWN && <li className="text-muted">and {(c.addresses.length - SHOWN).toLocaleString()} more</li>}
        </ul>
      )}
    </li>
  );
}
