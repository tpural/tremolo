import { describe, expect, it } from "vitest";
import { bucket, lastWords, lookBack, perBucket, RANGES, rangeSeconds, step } from "./time";

describe("time", () => {
  it("has ranges past a month", () => {
    expect(rangeSeconds("1y")).toBe(365 * 86400);
    expect((365 * 86400) / step(rangeSeconds("1y"))).toBeLessThan(400);
  });
  it("writes look-backs in days", () => {
    expect(lookBack(86400)).toBe("1 day");
    expect(lookBack(7 * 86400)).toBe("7 days");
    expect(lookBack(365 * 86400)).toBe("1 year");
  });
});

describe("ranges in links", () => {
  it("shows the picker only where the range is read", async () => {
    const { usesRange, withRange } = await import("./time");
    expect(usesRange("/hosts")).toBe(true);
    // Home is a status page: no time range.
    expect(usesRange("/")).toBe(false);
    expect(usesRange("/hosts/gpu01")).toBe(true);
    expect(usesRange("/alerts")).toBe(false);
    expect(usesRange("/frontend")).toBe(false);
    expect(usesRange("/frontend/angelorooms")).toBe(true);
    expect(withRange("/hosts", "7d")).toBe("/hosts?range=7d");
    expect(withRange("/", "7d")).toBe("/");
    expect(withRange("/runbooks", "7d")).toBe("/runbooks");
    expect(withRange("/logs?q=x", "1h")).toBe("/logs?q=x");
    expect(withRange("?ip=1.2.3.4", "30d")).toBe("?ip=1.2.3.4&range=30d");
    // A dashboard can open with another range, so 1h has to be said there.
    expect(withRange("?ip=1.2.3.4", "1h")).toBe("?ip=1.2.3.4&range=1h");
    expect(withRange("/d/x", "1h")).toBe("/d/x?range=1h");
    expect(withRange("/d/x", null)).toBe("/d/x");
    expect(withRange("?ip=1.2.3.4&range=7d", "30d")).toBe("?ip=1.2.3.4&range=7d");
  });
});

describe("ranges as words and bars", () => {
  it("writes every range", () => {
    expect(RANGES.map((r) => lastWords(r.label))).toEqual([
      "last 15 minutes",
      "last hour",
      "last 6 hours",
      "last 24 hours",
      "last 7 days",
      "last 30 days",
      "last 90 days",
      "last year",
    ]);
    expect(lastWords("soon")).toBe("");
  });
  it("draws a readable number of bars for every range", () => {
    for (const r of RANGES) {
      const n = r.seconds / bucket(r.seconds);
      expect(n).toBeGreaterThanOrEqual(40);
      expect(n).toBeLessThanOrEqual(96);
    }
    expect(perBucket(3600)).toBe("per hour");
    expect(perBucket(3 * 3600)).toBe("per 3 hours");
    expect(perBucket(7 * 86400)).toBe("per 7 days");
  });
});
