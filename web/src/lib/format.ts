const SI = ["", "K", "M", "G", "T", "P"];
const IEC = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];

function scaled(v: number, base: number, units: string[], sep: string): string {
  let i = 0;
  let n = Math.abs(v);
  while (n >= base && i < units.length - 1) {
    n /= base;
    i++;
  }
  const s = (Math.sign(v) * n).toFixed(n >= 100 || i === 0 ? 0 : 1);
  return units[i] ? `${s}${sep}${units[i]}` : s;
}

/** formatValue formats a number for a unit, short enough for a chart axis. */
export function formatValue(v: number | null | undefined, unit = "short"): string {
  if (v == null || Number.isNaN(v)) return "–";
  switch (unit) {
    case "percent":
      return `${v.toFixed(v >= 10 ? 0 : 1)}%`;
    case "percentunit":
      return `${(v * 100).toFixed(v >= 0.1 ? 0 : 1)}%`;
    case "bytes":
      return scaled(v, 1024, IEC, " ");
    case "bytes/s":
      return `${scaled(v, 1024, IEC, " ")}/s`;
    case "seconds":
      return duration(v);
    case "ms":
      return duration(v / 1000);
    case "celsius":
      return `${v.toFixed(0)}°C`;
    default: {
      if (Math.abs(v) < 1000) return Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 1 ? 2 : 1);
      return scaled(v, 1000, SI, "");
    }
  }
}

/** duration formats seconds as the largest one or two units. */
export function duration(s: number): string {
  if (s < 0.001) return `${(s * 1e6).toFixed(0)}µs`;
  if (s < 1) return `${(s * 1000).toFixed(0)}ms`;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${Math.round(s % 60) ? ` ${Math.round(s % 60)}s` : ""}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
  return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ""}`;
}

/** ago describes how long ago an ISO time was. */
export function ago(iso?: string, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t) || t <= 0) return "";
  return duration(Math.max(0, (now - t) / 1000));
}

/** pause writes the time between two commands, e.g. "+0.5s", "+5s" or "+1m 22s". */
export function pause(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  return `+${s < 1 ? `${s.toFixed(1)}s` : duration(s < 10 ? Math.round(s * 10) / 10 : Math.round(s)).replace(".0s", "s")}`;
}

/** agoWords is ago for a sentence: "just now" or "3h 5m ago". */
export function agoWords(iso?: string, now = Date.now()): string {
  const t = Date.parse(iso ?? "");
  if (Number.isNaN(t)) return "";
  return now - t < 60_000 ? "just now" : `${ago(iso, now)} ago`;
}

/** until describes how long until an ISO time. */
export function until(iso?: string, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return duration(Math.max(0, (t - now) / 1000));
}

/** legend fills a template like "{{pod}} on {{node}}" from series labels. */
export function legend(template: string | undefined, metric: Record<string, string>): string {
  if (!template) {
    const { __name__, ...rest } = metric;
    const parts = Object.entries(rest).map(([k, v]) => `${k}="${v}"`);
    return parts.length ? `${__name__ ?? ""}{${parts.join(", ")}}` : (__name__ ?? "value");
  }
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => metric[k] ?? "");
}

/** substitute replaces $name variables in a query. Values are quoted-string safe. */
export function substitute(query: string, vars: Record<string, string>): string {
  return query.replace(/\$(\w+)/g, (m, k: string) => (k in vars ? vars[k].replace(/\\/g, "\\\\").replace(/"/g, '\\"') : m));
}

/** goMinutes reads a Go duration such as "1h10m0s" as whole minutes. */
export function goMinutes(d: string | undefined): number {
  let total = 0;
  for (const [, n, unit] of (d ?? "").matchAll(/([\d.]+)(h|ms|m|s|us|µs|ns)/g)) {
    total += Number(n) * ({ h: 60, m: 1, s: 1 / 60 } as Record<string, number>)[unit]! || 0;
  }
  return Math.round(total);
}

/**
 * fillLink builds a link from a template such as "?session={session}", with
 * each {field} taken from the log line, encoded. Undefined if a field is
 * missing or the result isn't a page of this site.
 */
export function fillLink(template: string, entry: Record<string, string>): string | undefined {
  let missing = false;
  const href = template.replace(/\{([\w.]+)\}/g, (_, k: string) => {
    const v = entry[k];
    if (v === undefined || v === "") missing = true;
    return encodeURIComponent(v ?? "");
  });
  if (missing || !(href.startsWith("?") || (href.startsWith("/") && !href.startsWith("//")))) return undefined;
  return href;
}

/** builtins are the variables every dashboard query has: $__range is the page's time range, e.g. "3600s". */
export function builtins(rangeSeconds: number): Record<string, string> {
  return { __range: `${rangeSeconds}s` };
}

/** outOfBounds reports whether a status check's number is a problem. */
export function outOfBounds(v: number, check: { below?: number; above?: number }): boolean {
  return (check.below != null && v < check.below) || (check.above != null && v > check.above);
}

/** emptyVars lists the variables a query uses that have no value. */
export function emptyVars(query: string, vars: Record<string, string>): string[] {
  return Object.keys(vars).filter((k) => vars[k] === "" && new RegExp(`\\$${k}(?!\\w)`).test(query));
}

/** anchor is a section's place in the page address: its id, or its title as words joined by dashes. */
export function anchor(section: { id?: string; title: string }): string {
  if (section.id) return section.id;
  const slug = section.title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `s-${slug || "section"}`;
}

/**
 * visible makes characters that hide or rewrite text show as escapes, for
 * text an attacker may have written: terminal controls such as ESC become
 * "\x1b", and right-to-left overrides and zero-width characters become
 * "\u202e" and the like, so a command can't recolor, reorder or hide what's
 * drawn beside it. Tabs and newlines stay; a lone carriage return shows as "\r".
 * Copying a value copies the original, not this.
 */
export function visible(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, (c) => (c === "\r" ? "\\r" : `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`))
    .replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Change is how a number moved from the period before: its direction and a few words. */
export interface Change {
  dir: "up" | "down" | "same";
  words: string;
}

/**
 * change says how `now` differs from `before`, the same count over the period just before:
 * a percentage when there's a base to compare with, else the plain difference.
 */
export function change(now: number, before: number, unit = "short"): Change | undefined {
  if (!Number.isFinite(now) || !Number.isFinite(before)) return undefined;
  if (now === before) return { dir: "same", words: "no change" };
  const dir = now > before ? "up" : "down";
  if (before === 0) return { dir, words: `${dir} from ${formatValue(0, unit)}` };
  const pct = Math.abs((now - before) / before) * 100;
  const shown = pct >= 10 ? pct.toFixed(0) : pct.toFixed(1);
  return { dir, words: shown === "0.0" ? `${dir} ${formatValue(Math.abs(now - before), unit)}` : `${dir} ${shown}%` };
}
