import type { Alert } from "./api";

export type AlertState = "pending" | "firing" | "acknowledged";

/** Span is one stretch of an alert's life in one state. `to` is undefined while it lasts. */
export interface Span {
  state: AlertState;
  from: number;
  to?: number;
}

/**
 * stateSpans is an alert's life as stretches of time: pending until it fired, firing until
 * someone acknowledged it, then acknowledged, each ending when it resolved (`resolved`) or
 * lasting still. Times that don't make sense (missing, out of order) are skipped, not guessed.
 */
export function stateSpans(a: Pick<Alert, "since" | "firingSince" | "acked"> & { resolved?: string }): Span[] {
  const t = (iso?: string) => {
    const n = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(n) ? undefined : n;
  };
  const since = t(a.since);
  const fired = t(a.firingSince);
  const acked = t(a.acked);
  const end = t(a.resolved);
  const marks: [AlertState, number | undefined][] = [
    ["pending", since],
    ["firing", fired],
    ["acknowledged", fired !== undefined ? acked : undefined],
  ];
  const known = marks.filter((m): m is [AlertState, number] => m[1] !== undefined).sort((x, y) => x[1] - y[1]);
  const spans: Span[] = known.map(([state, from], i) => ({ state, from, to: known[i + 1]?.[1] ?? end }));
  // A firing alert's pending stretch can be zero long (it fired at once): leave it out.
  return spans.filter((s) => s.to === undefined || s.to > s.from || s === spans[spans.length - 1]);
}
