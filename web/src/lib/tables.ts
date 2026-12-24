import type { Column, LogEntry } from "./api";

export type SortDir = "asc" | "desc";
export interface Sort {
  /** The column's place in the table, since two columns can show one field. */
  column: number;
  dir: SortDir;
}

const TEXT = new Set(["", "text", "time", "country", "badge", "tags"]);

/** numeric is whether a column holds numbers, which line up right and sort by value. */
export function numeric(c: Column): boolean {
  return !TEXT.has(c.format ?? "");
}

/** firstDir is how a column sorts on its first click: biggest and newest first, words A to Z. */
export function firstDir(c: Column): SortDir {
  return numeric(c) || c.format === "time" ? "desc" : "asc";
}

/** nextSort cycles a heading's clicks: first way, the other way, then back to the query's own order. */
export function nextSort(current: Sort | null, column: number, c: Column): Sort | null {
  const first = firstDir(c);
  if (!current || current.column !== column) return { column, dir: first };
  if (current.dir === first) return { column, dir: first === "asc" ? "desc" : "asc" };
  return null;
}

/**
 * sortRows orders rows by one column, leaving the input alone. Numbers and
 * times sort by value and words naturally ("node-2" before "node-10"); empty
 * values go last either way. Countries sort by name when names are known.
 */
export function sortRows(rows: LogEntry[], c: Column, dir: SortDir, names?: (v: string) => string): LogEntry[] {
  const key = (v: string): number | string => {
    if (numeric(c)) return Number(v);
    if (c.format === "time") return Date.parse(v);
    if (c.format === "country" && names) return names(v);
    return v;
  };
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: row[c.field] ?? "" }))
    .sort((a, b) => {
      const ka = a.v === "" ? NaN : key(a.v);
      const kb = b.v === "" ? NaN : key(b.v);
      const missA = typeof ka === "number" && Number.isNaN(ka);
      const missB = typeof kb === "number" && Number.isNaN(kb);
      if (missA || missB) return missA === missB ? a.i - b.i : missA ? 1 : -1;
      const order =
        typeof ka === "number" && typeof kb === "number"
          ? ka - kb
          : String(ka).localeCompare(String(kb), undefined, { numeric: true, sensitivity: "base" });
      return order * sign || a.i - b.i;
    })
    .map((x) => x.row);
}
