import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { api, type GraphFields, type Panel as PanelSpec } from "../lib/api";
import { countryName } from "../lib/countries";
import { fillLink } from "../lib/format";
import { clusters, ring, type Cluster, type GraphLink } from "../lib/graph";
import { useKeep } from "../lib/hooks";
import { Empty, Problem } from "./Panel";

const ROWS = 2000; // the most a log query returns
const SHOWN = 24; // dots in a cluster, until "Show all"
const WIDE = 12; // dots from which a cluster gets a row to itself
const LONGEST = 24; // characters of a label
const LETTER = 7.3; // the width of one, in the label's font

const short = (s: string) => (s.length > LONGEST ? `${s.slice(0, LONGEST - 1)}…` : s);

/** GraphPanel draws log lines, each a link between two things, as a cluster of dots per group. Field values are only ever shown as text. */
export function GraphPanel({ panel, query, rangeSeconds }: { panel: PanelSpec; query: string; rangeSeconds: number }) {
  const fields = panel.graph as GraphFields;
  const q = useQuery({
    queryKey: ["rows", query, rangeSeconds, ROWS],
    queryFn: ({ signal }) => {
      const end = Math.floor(Date.now() / 1000);
      return api.rows(query, end - rangeSeconds, end, ROWS, signal);
    },
    refetchInterval: 60_000,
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

export function ClusterView({ cluster, link, places, countries }: { cluster: Cluster; link?: string; places?: Record<string, string>; countries: boolean }) {
  const keep = useKeep();
  const [focus, setFocus] = useState<Focus>(null);
  const [all, setAll] = useState(false);
  const nodes = all ? cluster.nodes : cluster.nodes.slice(0, SHOWN);
  const index = new Map(nodes.map((n, i) => [n, i]));
  const links = cluster.links.filter((l) => index.has(l.from) && index.has(l.to));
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
  const extra = cluster.nodes.length - nodes.length;

  return (
    <figure className={`flex min-w-0 flex-col items-center ${nodes.length > WIDE ? "col-span-full" : ""}`} onPointerLeave={() => setFocus(null)}>
      <figcaption className="text-center">
        <span className="font-semibold">{cluster.name}</span> <span className="text-xs text-muted tabular-nums">{cluster.nodes.length}</span>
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
                  <title>{n}</title>
                  <tspan x={s.labelX} dy={countries ? "-0.2em" : "0.35em"}>
                    {short(n)}
                  </tspan>
                  {countries && (
                    <tspan x={s.labelX} dy="1.2em" className="font-sans text-[11px]" style={{ fill: "var(--muted)" }}>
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
        {detail}
        {!focus && extra > 0 && ` (and ${extra.toLocaleString()} more not drawn)`}
      </p>
      {cluster.nodes.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="text-xs text-accent hover:underline">
          {all ? `Show the first ${SHOWN}` : `Show all ${cluster.nodes.length.toLocaleString()}`}
        </button>
      )}
    </figure>
  );
}
