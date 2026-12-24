export const RANGES = [
  { label: "15m", seconds: 15 * 60 },
  { label: "1h", seconds: 3600 },
  { label: "6h", seconds: 6 * 3600 },
  { label: "24h", seconds: 24 * 3600 },
  { label: "7d", seconds: 7 * 24 * 3600 },
  { label: "30d", seconds: 30 * 24 * 3600 },
  { label: "90d", seconds: 90 * 24 * 3600 },
  { label: "1y", seconds: 365 * 24 * 3600 },
] as const;

export type RangeLabel = (typeof RANGES)[number]["label"];

export function rangeSeconds(label: string): number {
  return RANGES.find((r) => r.label === label)?.seconds ?? 3600;
}

/** usesRange reports whether the page at path reads the time range, so the picker shows only there. */
export function usesRange(path: string): boolean {
  if (path === "/hosts" || path === "/logs" || path === "/traces" || path === "/storage") return true;
  return ["/hosts/", "/d/", "/traces/", "/frontend/"].some((p) => path.startsWith(p));
}

/** withRange keeps the range in a link to a page that reads it. */
export function withRange(to: string, range: string | null): string {
  // 1h is what pages open with, except that a dashboard can choose its own.
  const own = to.startsWith("?") || to.startsWith("/d/");
  if (!range || (range === "1h" && !own) || /[?&]range=/.test(to)) return to;
  // A link that starts with "?" stays on the page it's on.
  if (!to.startsWith("?") && !usesRange(to.split("?")[0])) return to;
  return `${to}${to.includes("?") ? "&" : "?"}range=${range}`;
}

/** LONG is past where queries get slow: the picker warns, and a timeout offers 7 days. */
export const LONG = 31 * 24 * 3600;

/** lookBack writes a range in seconds as days, e.g. "7 days". */
export function lookBack(seconds: number): string {
  const d = Math.round(seconds / 86400);
  if (d >= 365 && d % 365 === 0) return d === 365 ? "1 year" : `${d / 365} years`;
  return d === 1 ? "1 day" : `${d} days`;
}

/** lastWords writes a range as words, e.g. "last 7 days". */
export function lastWords(label: string): string {
  const m = /^(\d+)([mhdy])$/.exec(label);
  if (!m) return "";
  const unit = { m: "minute", h: "hour", d: "day", y: "year" }[m[2]]!;
  return m[1] === "1" ? `last ${unit}` : `last ${m[1]} ${unit}s`;
}

/** bucket picks how much time one bar counts, for about 50 to 90 bars. */
export function bucket(seconds: number): number {
  const nice = [15, 60, 300, 900, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86400, 2 * 86400, 7 * 86400];
  return nice.find((n) => seconds / n <= 96) ?? 7 * 86400;
}

/** perBucket says what a bar counts, e.g. "per 3 hours". */
export function perBucket(seconds: number): string {
  for (const [size, unit] of [[86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]] as const) {
    if (seconds % size === 0) return seconds === size ? `per ${unit}` : `per ${seconds / size} ${unit}s`;
  }
  return "";
}

/** step picks a query resolution giving about 240 points, rounded to a nice interval. */
export function step(seconds: number): number {
  const raw = seconds / 240;
  const nice = [15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];
  return nice.find((n) => n >= raw) ?? 172800;
}
