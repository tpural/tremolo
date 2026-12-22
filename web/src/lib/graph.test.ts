import { describe, expect, it } from "vitest";
import type { LogEntry } from "./api";
import { bunches, clusters, networkOf, ring } from "./graph";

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

  it("puts linked things next to each other, so a chain stays one line", () => {
    // A chain 1-2-...-40, as long groups usually are, given out of order.
    const ids = Array.from({ length: 40 }, (_, i) => String(i + 1));
    const rows = ids.slice(1).map((b, i) => ({ a: ids[i], b, g: "Chain" })).reverse();
    const [c] = clusters(rows, f);
    expect(c.nodes).toHaveLength(40);
    const linked = (x: string, y: string) => c.links.some((l) => (l.from === x && l.to === y) || (l.from === y && l.to === x));
    // The first 24, which are drawn before "Show all", are all linked to the one before them.
    for (let i = 1; i < 24; i++) expect(linked(c.nodes[i - 1], c.nodes[i])).toBe(true);
  });

  it("starts from the most linked and keeps every thing once, even apart", () => {
    const rows = [{ a: "hub", b: "x", g: "G" }, { a: "hub", b: "y", g: "G" }, { a: "hub", b: "z", g: "G" }, { a: "p", b: "q", g: "G" }];
    const [c] = clusters(rows, f);
    expect(c.nodes[0]).toBe("hub");
    expect([...c.nodes].sort()).toEqual(["hub", "p", "q", "x", "y", "z"]);
  });

  it("keeps weights between 0 and 1", () => {
    const rows = [{ a: "x", b: "y", g: "G", w: "7" }, { a: "x", b: "z", g: "G", w: "lots" }];
    expect(clusters(rows, f)[0].links.map((l) => l.weight)).toEqual([1, 0]);
  });

  it("keeps the biggest total given, and never less than what is drawn", () => {
    const rows = [{ a: "x", b: "y", g: "G", t: "9" }, { a: "y", b: "z", g: "G", t: "12" }, { a: "1", b: "2", g: "H", t: "odd" }];
    const got = clusters(rows, { ...f, total: "t" });
    expect(got.map((c) => [c.name, c.total])).toEqual([["G", 12], ["H", 2]]);
    expect(clusters(rows, f)[0].total).toBe(3);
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

describe("bunches", () => {
  it("names /16 networks, and nothing for other things", () => {
    expect(networkOf("203.0.113.9")).toBe("203.0.0.0/16");
    expect(networkOf("2001:db8::1")).toBe("");
    expect(networkOf("host.example")).toBe("");
  });

  it("puts the biggest bunch first and the ones without a key last", () => {
    const got = bunches(["198.51.100.1", "x", "203.0.113.1", "203.0.113.2", "198.51.7.7"], networkOf, "Other");
    expect(got.map((b) => [b.name, b.nodes.length])).toEqual([
      ["198.51.0.0/16", 2],
      ["203.0.0.0/16", 2],
      ["Other", 1],
    ]);
    expect(got[1].nodes).toEqual(["203.0.113.1", "203.0.113.2"]);
  });
});
