import { describe, expect, it } from "vitest";
import { toggle } from "./legend";

const list = (s: Set<number>) => [...s].sort();

describe("toggle", () => {
  it("shows a series alone on a click, and everything on a second click", () => {
    const alone = toggle(new Set(), 1, 3, false);
    expect(list(alone)).toEqual([0, 2]);
    expect(list(toggle(alone, 1, 3, false))).toEqual([]);
  });

  it("switches to another series alone", () => {
    expect(list(toggle(new Set([0, 2]), 2, 3, false))).toEqual([0, 1]);
  });

  it("hides or shows one series with a modifier key", () => {
    expect(list(toggle(new Set(), 0, 3, true))).toEqual([0]);
    expect(list(toggle(new Set([0]), 0, 3, true))).toEqual([]);
  });

  it("never hides every series", () => {
    expect(list(toggle(new Set([0, 1]), 2, 3, true))).toEqual([]);
  });
});
