import { describe, expect, it } from "vitest";
import { rank, score, type JumpItem } from "./palette";

const items: JumpItem[] = [
  { label: "Hosts", group: "Pages", to: "/hosts" },
  { label: "Logs", group: "Pages", to: "/logs", keywords: "search" },
  { label: "Alert history", group: "Pages", to: "/alerts/history" },
  { label: "Alerts", group: "Pages", to: "/alerts" },
  { label: "Web shop", group: "Dashboards", to: "/d/shop", hint: "Services" },
  { label: "node-a.example", group: "Hosts", to: "/hosts/node-a.example" },
];

describe("rank", () => {
  it("keeps every item in order for an empty box", () => {
    expect(rank(items, "  ").map((i) => i.label)).toEqual(items.map((i) => i.label));
  });

  it("puts names that start with what's typed first, shorter first", () => {
    expect(rank(items, "al").map((i) => i.label)).toEqual(["Alerts", "Alert history"]);
  });

  it("needs every word, in any order, from the label, hint or keywords", () => {
    expect(rank(items, "history alert").map((i) => i.label)).toEqual(["Alert history"]);
    expect(rank(items, "services").map((i) => i.label)).toEqual(["Web shop"]);
    expect(rank(items, "search").map((i) => i.label)).toEqual(["Logs"]);
    expect(rank(items, "alert zzz")).toEqual([]);
  });

  it("prefers a word's start to its middle", () => {
    expect(score(items[5], "example")).toBeGreaterThan(score(items[5], "xample"));
  });

  it("treats what's typed as text, not a pattern", () => {
    expect(rank(items, "(.*")).toEqual([]);
  });

  it("stops at the limit", () => {
    expect(rank(items, "", 2)).toHaveLength(2);
  });
});
