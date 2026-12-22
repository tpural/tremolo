import { focusManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { freshness, isPaused, setPaused } from "./live";

describe("freshness", () => {
  const now = 1_000_000_000;
  it("rounds so the words don't change every second", () => {
    expect(freshness(now - 3_000, now)).toBe("just now");
    expect(freshness(now - 47_000, now)).toBe("40s ago");
    expect(freshness(now - 3 * 60_000 - 5_000, now)).toBe("3m ago");
    expect(freshness(now - 5 * 3600_000, now)).toBe("5h ago");
    expect(freshness(now - 50 * 3600_000, now)).toBe("2d ago");
  });
  it("never says a time in the future", () => {
    expect(freshness(now + 5_000, now)).toBe("just now");
  });
});

describe("setPaused", () => {
  afterEach(() => setPaused(false));
  it("stops interval refetches by marking queries unfocused, and gives focus back on resume", () => {
    setPaused(true);
    expect(isPaused()).toBe(true);
    expect(focusManager.isFocused()).toBe(false);
    setPaused(false);
    expect(isPaused()).toBe(false);
    // Back to following the page's visibility, which is visible (or absent) under test.
    expect(focusManager.isFocused()).toBe(true);
  });
});
