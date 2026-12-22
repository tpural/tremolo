import { describe, expect, it } from "vitest";
import type { Column, LogEntry } from "./api";
import { nextSort, sortRows } from "./tables";

const col = (format?: string): Column => ({ field: "f", title: "F", format });
const rows = (...vs: (string | undefined)[]): LogEntry[] => vs.map((f): LogEntry => (f === undefined ? {} : { f }));
const values = (r: LogEntry[]) => r.map((x) => x.f);

describe("sortRows", () => {
  it("sorts numbers by value, with empty and non-numbers last", () => {
    expect(values(sortRows(rows("10", "9", "", "100", "x"), col("short"), "desc"))).toEqual(["100", "10", "9", "", "x"]);
    expect(values(sortRows(rows("10", "9", "100"), col("short"), "asc"))).toEqual(["9", "10", "100"]);
  });

  it("sorts words naturally, so addresses and numbered names come in order", () => {
    expect(values(sortRows(rows("192.0.2.10", "192.0.2.9", "198.51.100.1"), col(), "asc"))).toEqual(["192.0.2.9", "192.0.2.10", "198.51.100.1"]);
    expect(values(sortRows(rows("node-10", "Node-2", "node-1"), col("badge"), "asc"))).toEqual(["node-1", "Node-2", "node-10"]);
  });

  it("sorts times by when, newest first going down", () => {
    expect(values(sortRows(rows("2026-01-02T00:00:00Z", "nonsense", "2026-03-01T00:00:00Z"), col("time"), "desc"))).toEqual([
      "2026-03-01T00:00:00Z",
      "2026-01-02T00:00:00Z",
      "nonsense",
    ]);
  });

  it("sorts countries by name when they're known", () => {
    const names: Record<string, string> = { "203.0.113.1": "Japan", "203.0.113.2": "Brazil" };
    expect(values(sortRows(rows("203.0.113.1", "203.0.113.2"), col("country"), "asc", (v) => names[v]))).toEqual(["203.0.113.2", "203.0.113.1"]);
  });

  it("keeps the query's order for ties and leaves its input alone", () => {
    const input = [{ f: "1", n: "a" }, { f: "1", n: "b" }, { f: "0", n: "c" }];
    expect(sortRows(input, col("short"), "desc").map((r) => r.n)).toEqual(["a", "b", "c"]);
    expect(input.map((r) => r.n)).toEqual(["a", "b", "c"]);
  });
});

describe("nextSort", () => {
  it("goes biggest first, smallest first, then back to the query's order", () => {
    const c = col("short");
    const a = nextSort(null, 2, c);
    expect(a).toEqual({ column: 2, dir: "desc" });
    const b = nextSort(a, 2, c);
    expect(b).toEqual({ column: 2, dir: "asc" });
    expect(nextSort(b, 2, c)).toBeNull();
  });

  it("starts words at A, and starts over on another column", () => {
    expect(nextSort({ column: 0, dir: "desc" }, 1, col())).toEqual({ column: 1, dir: "asc" });
  });
});
