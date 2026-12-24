import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Column, LogEntry } from "../lib/api";
import { Value } from "./LogPanels";

const draw = (column: Partial<Column>, row: LogEntry, countries?: Record<string, string>) =>
  renderToStaticMarkup(<Value column={{ field: "f", title: "F", ...column }} row={row} countries={countries} />);

describe("Value", () => {
  it("shows hostile text as text in every format", () => {
    for (const format of ["text", "badge", "short", "time", "country"]) {
      expect(draw({ format }, { f: "<img src=x onerror=alert(1)>" }, {})).not.toContain("<img");
    }
  });
  it("formats numbers, units and missing values", () => {
    expect(draw({ format: "short" }, { f: "1200" })).toBe("1.2K");
    expect(draw({ format: "ms" }, { f: "820" })).toBe("820ms");
    expect(draw({ format: "short" }, { f: "0" })).toBe("0");
    expect(draw({ format: "short" }, {})).toContain("–");
    expect(draw({ format: "time" }, { f: "nonsense" })).toContain("–");
  });
  it("names an address's country, or says it's unknown", () => {
    expect(draw({ format: "country" }, { f: "203.0.113.9" }, { "203.0.113.9": "FR" })).toBe("France");
    expect(draw({ format: "country" }, { f: "203.0.113.9" }, {})).toBe("Unknown");
  });
  it("makes highlighted badges stand out", () => {
    expect(draw({ format: "badge", highlight: ["Human"] }, { f: "Human" })).toContain("text-warn-ink");
    expect(draw({ format: "badge", highlight: ["Human"] }, { f: "Bot" })).not.toContain("text-warn-ink");
    // Never the link colour: a highlighted badge isn't a link.
    expect(draw({ format: "badge", highlight: ["Human"] }, { f: "Human" })).not.toContain("text-accent");
  });
});

describe("Value with control characters", () => {
  it("shows an escape sequence or a right-to-left override instead of acting on it", () => {
    expect(draw({}, { f: "\u001b[2J\u202eevil" })).toBe("\\x1b[2J\\u202eevil");
    expect(draw({ format: "badge" }, { f: "ro\u200bot" })).toContain("ro\\u200bot");
  });
});
