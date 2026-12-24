import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { api, type GraphFields, type Panel as PanelSpec } from "../lib/api";
import { countryName } from "../lib/countries";
import { fillLink, visible } from "../lib/format";
import { bunches, clusters, networkOf, ring, type Cluster, type GraphLink } from "../lib/graph";
import { useKeep } from "../lib/hooks";
import { usePanelScope } from "../lib/panelScope";
import { Empty, Problem } from "./Panel";
import { field, fieldSm, seg } from "./ui";
import { useRefresh } from "../lib/refresh";

const ROWS = 2000; // the most a log query returns
const SHOWN = 24; // dots drawn as a ring with lines; bigger clusters are bunched dots
const WIDE = 12; // dots from which a cluster gets a row to itself
const LONGEST = 24; // characters of a label
const LETTER = 7.3; // the width of one, in the label's font

const short = (s: string) => (s.length > LONGEST ? `${s.slice(0, LONGEST - 1)}…` : s);

/** GraphPanel draws log lines, each a link between two things, as a cluster of dots per group. Field values are only ever shown as text. */
export function GraphPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  // At least a minute: what these show changes when the Dagster jobs run, every few minutes.
  const refresh = useRefresh(60_000);
  const fields = panel.graph as GraphFields;
  const scope = usePanelScope();
  const q = useQuery({
    queryKey: ["rows", query, rangeSeconds, ROWS],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      return api.rows(query, end - rangeSeconds, end, ROWS, signal, scope);
    },
    refetchInterval: refresh,
    placeholderData: (prev) => prev,
  });
  const groups = useMemo(() => clusters(q.data ?? [], fields), [q.data, fields]);
  const ips = useMemo(() => (fields.countries ? [...new Set(groups.flatMap((g) => g.nodes))].sort() : []), [groups, fields]);
  const geo = useQuery({
    queryKey: ["geo", ips],
    queryFn: ({ signal }) => api.countries(ips, signal),
    enabled: ips.length > 0,
    staleTime: Infinity,
    placeholderData: (prev) => prev,
  });
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <div className="h-56 animate-pulse rounded-lg bg-panel-2" />;
  if (!groups.length) return <Empty text={panel.empty} />;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-x-6 gap-y-8 pt-2">
      {groups.map((g) => (
        <ClusterView key={g.name} cluster={g} link={panel.link} places={fields.countries ? (geo.error ? {} : geo.data) : undefined} countries={!!fields.countries} />
      ))}
      {q.data.length >= ROWS && <p className="col-span-full text-xs text-muted">Only the first {ROWS.toLocaleString()} links are shown.</p>}
    </div>
  );
}

type Focus = { node: string } | { link: GraphLink } | null;

type Props = { cluster: Cluster; link?: string; places?: Record<string, string>; countries: boolean };

export function ClusterView(props: Props) {
  // Past SHOWN, a ring's labels only fit shrunk too small to read and its lines become a tangle.
  return props.cluster.nodes.length > SHOWN ? <DotCloud {...props} /> : <RingView {...props} />;
}

/** Count says how many are shown, and how many more the group has outside the time range. */
function Count({ cluster }: { cluster: Cluster }) {
  const more = cluster.total - cluster.nodes.length;
  return (
    <span className="text-xs text-muted tabular-nums">
      {cluster.nodes.length.toLocaleString()}
      {more > 0 && <span title="In this group but not seen in the time range"> + {more.toLocaleString()} earlier</span>}
    </span>
  );
}

function RingView({ cluster, link, places, countries }: Props) {
  const keep = useKeep();
  const [focus, setFocus] = useState<Focus>(null);
  const nodes = cluster.nodes;
  const index = new Map(nodes.map((n, i) => [n, i]));
  const links = cluster.links;
  const place = (n: string) => (countries && places ? countryName(places[n] ?? "") : "");
  const longest = Math.max(...nodes.map((n) => Math.max(short(n).length, short(place(n)).length)));
  const { width, height, spots } = ring(nodes.length, longest * LETTER, countries ? 2 : 1);

  const node = focus && "node" in focus ? focus.node : null;
  const line = focus && "link" in focus ? focus.link : null;
  const lit = (l: GraphLink) => l === line || l.from === node || l.to === node;
  const near = (n: string) => !focus || n === node || links.some((l) => lit(l) && (l.from === n || l.to === n));

  let detail = cluster.note;
  if (line) detail = `${line.from} and ${line.to}${line.label ? `: ${line.label}` : ""}`;
  if (node) {
    const mine = cluster.links.filter((l) => l.from === node || l.to === node);
    const why = [...new Set(mine.map((l) => l.label).filter(Boolean))];
    detail = `${node}${place(node) ? ` (${place(node)})` : ""} is linked to ${mine.length} ${mine.length === 1 ? "other" : "others"}${why.length === 1 ? `: ${why[0]}` : ""}`;
  }

  return (
    <figure className={`flex min-w-0 flex-col items-center ${nodes.length > WIDE ? "col-span-full" : ""}`} onPointerLeave={() => setFocus(null)}>
      <figcaption className="text-center">
        <span className="font-semibold">{visible(cluster.name)}</span> <Count cluster={cluster} />
      </figcaption>
      <div className="flex w-full flex-1 items-center justify-center py-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ maxWidth: width }}
          className="block h-auto w-full"
          role="group"
          aria-label={`${cluster.name}: ${cluster.nodes.length} linked together`}
        >
          {links.map((l) => {
            const [a, b] = [spots[index.get(l.from)!], spots[index.get(l.to)!]];
            const ends = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
            return (
              <g key={`${l.from} ${l.to}`} onPointerEnter={() => setFocus({ link: l })}>
                <line
                  {...ends}
                  strokeWidth={1 + 2 * l.weight}
                  strokeLinecap="round"
                  style={{ stroke: lit(l) ? "var(--accent)" : "var(--border-strong)", opacity: !focus ? 0.7 : lit(l) ? 1 : 0.2 }}
                />
                {/* Easier to point at than the line. */}
                <line {...ends} strokeWidth={12} stroke="transparent" />
              </g>
            );
          })}
          {nodes.map((n, i) => {
            const s = spots[i];
            const to = link && fillLink(link, { id: n });
            const dot = (
              <>
                <circle cx={s.x} cy={s.y} r={14} fill="transparent" />
                <circle cx={s.x} cy={s.y} r={node === n ? 8 : 6.5} strokeWidth={2} style={{ fill: "var(--accent)", stroke: "var(--panel)" }} />
                <text x={s.labelX} y={s.labelY} textAnchor={s.anchor} className="font-mono text-[12px]" style={{ fill: "var(--text)" }}>
                  <title>{visible(n)}</title>
                  <tspan x={s.labelX} dy={countries ? "-0.2em" : "0.35em"}>
                    {short(visible(n))}
                  </tspan>
                  {countries && (
                    <tspan x={s.labelX} dy="1.2em" className="font-sans text-xs" style={{ fill: "var(--muted)" }}>
                      {short(place(n))}
                    </tspan>
                  )}
                </text>
              </>
            );
            const events = { onPointerEnter: () => setFocus({ node: n }), onFocus: () => setFocus({ node: n }), onBlur: () => setFocus(null) };
            const style = { opacity: near(n) ? 1 : 0.35 };
            return to ? (
              <Link key={n} to={keep(to)} aria-label={`Open ${n}`} {...events} style={style} className="hover:underline">
                {dot}
              </Link>
            ) : (
              <g key={n} {...events} style={style}>
                {dot}
              </g>
            );
          })}
        </svg>
      </div>
      {/* Two lines' room, so pointing at things doesn't move the page. */}
      <p className="min-h-8 max-w-sm text-center text-xs text-balance text-muted">
        {visible(detail ?? "")}
      </p>
    </figure>
  );
}

type GroupBy = "country" | "network";

/**
 * DotCloud shows a big cluster as dots bunched by country or network, which says more about a botnet
 * than a hundred crossing lines. Pointing at a dot names it and lights up the ones it is linked to; the
 * filter keeps the dots whose address, network or country matches.
 */
function DotCloud({ cluster, link, places, countries }: Props) {
  const keep = useKeep();
  const [focus, setFocus] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [by, setBy] = useState<GroupBy>(countries ? "country" : "network");
  const place = (n: string) => (countries && places ? countryName(places[n] ?? "") : "");
  const key = by === "country" ? place : networkOf;
  const other = by === "country" ? "Unknown" : "Other";
  const groups = useMemo(() => bunches(cluster.nodes, key, other), [cluster.nodes, by, places]); // eslint-disable-line react-hooks/exhaustive-deps
  const neighbours = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const l of cluster.links) {
      m.set(l.from, (m.get(l.from) ?? new Set()).add(l.to));
      m.set(l.to, (m.get(l.to) ?? new Set()).add(l.from));
    }
    return m;
  }, [cluster.links]);
  const q = filter.trim().toLowerCase();
  const matches = (n: string) => !q || n.toLowerCase().includes(q) || place(n).toLowerCase().includes(q) || networkOf(n).includes(q);
  const shown = cluster.nodes.filter(matches).length;
  const near = focus ? neighbours.get(focus) : undefined;

  let detail = cluster.note;
  if (focus) {
    const mine = cluster.links.filter((l) => l.from === focus || l.to === focus);
    const why = [...new Set(mine.map((l) => l.label).filter(Boolean))];
    const where = [place(focus), networkOf(focus)].filter(Boolean).join(", ");
    // A big group's lines are only enough to hold it together, so say what it shares, not how many lines.
    detail = `${focus}${where ? ` (${where})` : ""}${why.length ? `: ${why.join(" · ")}` : ""}`;
  }

  return (
    <figure className="col-span-full flex min-w-0 flex-col gap-3" onPointerLeave={() => setFocus(null)}>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span>
          <span className="font-semibold">{visible(cluster.name)}</span> <Count cluster={cluster} />
        </span>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onFocus={() => setFocus(null)}
          placeholder={countries ? "Filter by address, network or country" : "Filter by address or network"}
          aria-label={`Filter ${cluster.name}`}
          className={`${field} ${fieldSm} w-64 max-w-full`}
        />
        {countries && (
          <div className={seg.wrap} role="group" aria-label="Group by">
            {(["country", "network"] as const).map((g) => (
              <button key={g} type="button" aria-pressed={by === g} className={seg.item} onClick={() => setBy(g)}>
                {g === "country" ? "By country" : "By network"}
              </button>
            ))}
          </div>
        )}
        {q && (
          <span className="text-xs text-muted tabular-nums" aria-live="polite">
            {shown.toLocaleString()} of {cluster.nodes.length.toLocaleString()} match
          </span>
        )}
      </figcaption>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-5 gap-y-3">
        {groups.map((g) => {
          const visible = g.nodes.filter(matches);
          if (!visible.length) return null;
          return (
            <div key={g.name} className="min-w-0">
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate font-medium" title={g.name}>
                  {g.name}
                </span>
                <span className="text-muted tabular-nums">{q ? `${visible.length}/${g.nodes.length}` : g.nodes.length}</span>
              </div>
              <ul className="flex flex-wrap gap-0.5" aria-label={`${g.name}: ${visible.length}`}>
                {visible.map((n) => {
                  const to = link && fillLink(link, { id: n });
                  const lit = n === focus || near?.has(n);
                  const dim = focus && !lit;
                  const where = [place(n), networkOf(n)].filter(Boolean).join(", ");
                  const label = where ? `${n} (${where})` : n;
                  const dot = (
                    <span
                      className={`block size-3 rounded-full border-2 border-panel transition-opacity ${n === focus ? "ring-2 ring-accent" : ""}`}
                      style={{ background: lit ? "var(--accent)" : "var(--border-strong)", opacity: dim ? 0.35 : 1 }}
                    />
                  );
                  const events = { onPointerEnter: () => setFocus(n), onFocus: () => setFocus(n), onBlur: () => setFocus(null), title: label };
                  return (
                    <li key={n}>
                      {to ? (
                        <Link to={keep(to)} aria-label={`Open ${label}`} className="block p-0.5" {...events}>
                          {dot}
                        </Link>
                      ) : (
                        <span tabIndex={0} aria-label={label} className="block p-0.5" {...events}>
                          {dot}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      {/* Two lines' room, so pointing at things doesn't move the page. */}
      <p className="min-h-8 text-xs text-balance text-muted">
        {visible(detail ?? "")}
        {!focus && (detail ? " · " : "") + "Point at a dot for its address and the ones it is linked to."}
      </p>
    </figure>
  );
}
