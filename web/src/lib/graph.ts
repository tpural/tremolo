import type { GraphFields, LogEntry } from "./api";

export interface GraphLink {
  from: string;
  to: string;
  label: string;
  /** 0 to 1. */
  weight: number;
}

export interface Cluster {
  name: string;
  note: string;
  /** How many things the whole group has; more than nodes.length when only some are shown. */
  total: number;
  /** Every thing in it, from the most linked one along its links. */
  nodes: string[];
  links: GraphLink[];
}

/** clusters sorts log lines, each a link between two things, into their groups, the biggest first. */
export function clusters(rows: LogEntry[], f: GraphFields): Cluster[] {
  const groups = new Map<string, { note: string; total: number; links: Map<string, GraphLink> }>();
  for (const r of rows) {
    const [from, to, name] = [r[f.from], r[f.to], r[f.group]];
    if (!from || !to || !name || from === to) continue;
    let g = groups.get(name);
    if (!g) groups.set(name, (g = { note: (f.note && r[f.note]) || "", total: 0, links: new Map() }));
    const total = f.total ? Number(r[f.total]) : 0;
    if (Number.isFinite(total)) g.total = Math.max(g.total, total);
    // Either way round it's the same link. The first line wins.
    const key = JSON.stringify([from, to].sort());
    if (g.links.has(key)) continue;
    const weight = f.weight ? Number(r[f.weight]) : 1;
    g.links.set(key, { from, to, label: (f.label && r[f.label]) || "", weight: Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0 });
  }
  return [...groups]
    .map(([name, { note, total, links }]) => {
      const list = [...links.values()];
      const degree = new Map<string, number>();
      for (const l of list) for (const n of [l.from, l.to]) degree.set(n, (degree.get(n) ?? 0) + 1);
      const nodes = walk(list, degree);
      return { name, note, total: Math.max(total, nodes.length), nodes, links: list };
    })
    .sort((a, b) => b.nodes.length - a.nodes.length || a.name.localeCompare(b.name));
}

/**
 * walk orders a group's things by following its links from the most linked one, depth first, so that
 * linked things sit next to each other on the ring and any first few drawn are linked to each other.
 * Sorting by links alone splits a chain, the usual shape of a long group, into dots with no lines.
 */
function walk(links: GraphLink[], degree: Map<string, number>): string[] {
  const order = (a: string, b: string) => degree.get(b)! - degree.get(a)! || a.localeCompare(b, undefined, { numeric: true });
  const next = new Map<string, string[]>();
  for (const l of links) {
    next.set(l.from, [...(next.get(l.from) ?? []), l.to]);
    next.set(l.to, [...(next.get(l.to) ?? []), l.from]);
  }
  for (const list of next.values()) list.sort(order);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const start of [...degree.keys()].sort(order)) {
    const stack = [start];
    while (stack.length) {
      const n = stack.pop()!;
      if (seen.has(n)) continue;
      seen.add(n);
      out.push(n);
      // Reversed, so the most linked neighbour comes off the stack first.
      for (const m of [...next.get(n)!].reverse()) if (!seen.has(m)) stack.push(m);
    }
  }
  return out;
}

export interface Spot {
  x: number;
  y: number;
  /** Where its label goes, away from the ring. */
  anchor: "start" | "middle" | "end";
  labelX: number;
  labelY: number;
}

export interface Ring {
  width: number;
  height: number;
  spots: Spot[];
}

const GAP = 14; // between a dot and its label
const LINE = 14; // a line of label

/**
 * ring places n dots clockwise on a circle from the top, with room outside it for labels of the given
 * width and lines. Down the sides they're evenly spaced by height, so labels never touch.
 */
export function ring(n: number, labelWidth: number, lines: number): Ring {
  const tall = lines * LINE;
  const bottom = n % 2 === 0;
  const side = Math.floor((n - 1) / 2);
  // How far down, from -1 to 1, each step goes. With no dot at the bottom, the last pair sits near it.
  const down = bottom ? 2 / (side + 1) : 1.8 / Math.max(1, side);
  const r = Math.max(52, (tall + 6) / down);
  const width = side ? 2 * (r + GAP + labelWidth) : labelWidth + 24;
  const height = 2 * (r + GAP + tall);
  const spot = (sin: number, dir: number): Spot => {
    const x = width / 2 + dir * r * Math.sqrt(Math.max(0, 1 - sin * sin));
    const y = height / 2 + r * sin;
    if (dir) return { x, y, anchor: dir > 0 ? "start" : "end", labelX: x + dir * GAP, labelY: y };
    return { x, y, anchor: "middle", labelX: x, labelY: y + sin * (GAP + tall / 2) };
  };
  const steps = Array.from({ length: side }, (_, i) => -1 + (i + 1) * down);
  const spots = [spot(-1, 0), ...steps.map((y) => spot(y, 1)), ...(bottom ? [spot(1, 0)] : []), ...steps.reverse().map((y) => spot(y, -1))];
  return { width, height, spots };
}

export interface Bunch {
  name: string;
  nodes: string[];
}

/** networkOf names the /16 an IPv4 address is in, or "" for anything else. */
export function networkOf(n: string): string {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(n);
  return m ? `${m[1]}.${m[2]}.0.0/16` : "";
}

/**
 * bunches sorts a big group's things by a key (a country, a network), the biggest bunch first; things
 * without one go last, under `other`. Within a bunch they keep the group's order.
 */
export function bunches(nodes: string[], key: (n: string) => string, other: string): Bunch[] {
  const by = new Map<string, string[]>();
  for (const n of nodes) {
    const k = key(n) || other;
    by.set(k, [...(by.get(k) ?? []), n]);
  }
  return [...by]
    .map(([name, nodes]) => ({ name, nodes }))
    .sort((a, b) => Number(a.name === other) - Number(b.name === other) || b.nodes.length - a.nodes.length || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
