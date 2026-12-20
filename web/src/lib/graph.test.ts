import { describe, expect, it } from "vitest";
import type { LogEntry } from "./api";
import { clusters, ring } from "./graph";

const f = { from: "a", to: "b", group: "g", note: "n", label: "why", weight: "w" };

describe("clusters", () => {
  it("groups links, the biggest group and the most linked first", () => {
    const got = clusters(
      [
        { a: "x", b: "y", g: "Two", why: "same key", w: "0.8" },
        { a: "1", b: "2", g: "Three", n: "note" },
        { a: "3", b: "2", g: "Three" },
      ],
      f,
    );
    expect(got.map((c) => [c.name, c.note, c.nodes])).toEqual([
      ["Three", "note", ["2", "1", "3"]],
      ["Two", "", ["x", "y"]],
    ]);
    expect(got[1].links).toEqual([{ from: "x", to: "y", label: "same key", weight: 0.8 }]);
  });

  it("leaves out repeats, loops and lines without both ends", () => {
    const rows: LogEntry[] = [{ a: "x", b: "y", g: "G" }, { a: "y", b: "x", g: "G" }, { a: "x", b: "x", g: "G" }, { a: "x", g: "G" } as LogEntry, { a: "x", b: "z" } as LogEntry];
    expect(clusters(rows, f)[0].links).toHaveLength(1);
    expect(clusters(rows, { ...f, weight: undefined })[0].links[0].weight).toBe(1);
  });

  it("keeps weights between 0 and 1", () => {
    const rows = [{ a: "x", b: "y", g: "G", w: "7" }, { a: "x", b: "z", g: "G", w: "lots" }];
    expect(clusters(rows, f)[0].links.map((l) => l.weight)).toEqual([1, 0]);
  });
});

describe("ring", () => {
  it.each([2, 3, 4, 5, 6, 7, 23, 24])("keeps %i dots and their labels inside and apart", (n) => {
    const { width, height, spots } = ring(n, 100, 2);
    expect(spots).toHaveLength(n);
    const boxes = spots.map((s) => {
      const left = s.anchor === "start" ? s.labelX : s.anchor === "end" ? s.labelX - 100 : s.labelX - 50;
      return { left, right: left + 100, top: s.labelY - 14, bottom: s.labelY + 14 };
    });
    for (const b of boxes) {
      expect(b.left).toBeGreaterThanOrEqual(-0.01);
      expect(b.right).toBeLessThanOrEqual(width + 0.01);
      expect(b.top).toBeGreaterThanOrEqual(-0.01);
      expect(b.bottom).toBeLessThanOrEqual(height + 0.01);
    }
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) expect(a.left < b.right - 0.01 && b.left < a.right - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01).toBe(false);
  });
});
