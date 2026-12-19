import { describe, expect, it } from "vitest";
import { bins, byCountry, countryName } from "./countries";
import world from "./world.json";

describe("countries", () => {
  it("groups addresses, most addresses first and unknown last", () => {
    const got = byCountry(
      [
        { ip: "1", hits: 500 },
        { ip: "2", hits: 1 },
        { ip: "3", hits: 9 },
        { ip: "4", hits: 1 },
        { ip: "5", hits: 1 },
        { ip: "6", hits: 1 },
      ],
      { "1": "SG", "2": "FR", "3": "FR" },
    );
    expect(got.map((c) => [c.name, c.addresses.map((a) => a.ip).join(), c.hits])).toEqual([
      ["France", "3,2", 10],
      ["Singapore", "1", 500],
      ["Unknown", "4,5,6", 3],
    ]);
    expect(countryName("<b>")).toBe("Unknown");
  });
  it("steps up to the highest count, always rising", () => {
    expect(bins(1)).toEqual([1]);
    expect(bins(3)).toEqual([1, 2, 3]);
    for (const max of [6, 7, 10, 60, 2000]) {
      const b = bins(max);
      expect(b.at(-1)).toBe(max);
      expect(b.every((v, i) => i === 0 || v > b[i - 1])).toBe(true);
    }
  });
  it("has a place on the map for small countries too", () => {
    const c = world.countries as Record<string, { d?: string; x?: number }>;
    expect(c.FR.d).toBeTruthy();
    expect(c.SG.d).toBeUndefined();
    expect(c.SG.x).toBeGreaterThan(0);
  });
});
