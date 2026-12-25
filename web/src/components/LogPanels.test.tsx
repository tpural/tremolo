import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Column, LogEntry } from "../lib/api";
import { cappedWords, Value } from "./LogPanels";

const draw = (column: Partial<Column>, row: LogEntry, countries?: Record<string, string>, max?: number) =>
  renderToStaticMarkup(<Value column={{ field: "f", title: "F", ...column }} row={row} countries={countries} max={max} />);

describe("Value", () => {
  it("puts toned values on the status scale, with an icon as well as a colour", () => {
    const tones = { Right: "good", Wrong: "bad", Odd: "purple" };
    const right = draw({ format: "badge", tones }, { f: "Right" });
    expect(right).toContain("text-good-ink");
    expect(right).toContain("<svg");
    expect(draw({ format: "badge", tones }, { f: "Wrong" })).toContain("text-bad-ink");
    // A level nobody knows, or a value without a tone, stays plain.
    expect(draw({ format: "badge", tones }, { f: "Odd" })).not.toContain("<svg");
    expect(draw({ format: "badge", tones }, { f: "Other" })).toContain("text-muted");
    // A tone wins over a highlight; tags take tones too.
    expect(draw({ format: "badge", tones, highlight: ["Wrong"] }, { f: "Wrong" })).not.toContain("text-warn-ink");
    expect(draw({ format: "tags", tones }, { f: "Right \u00b7 Other" })).toContain("text-good-ink");
  });
  it("shows hostile text as text in every format", () => {
    for (const format of ["text", "badge", "tags", "bar", "short", "time", "country"]) {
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

describe("tags and bars", () => {
  it("draws each item of a list as a chip, highlighting the ones to notice", () => {
    const html = draw({ format: "tags", highlight: ["Same SSH key"] }, { f: "Same SSH key \u00b7 Same commands" });
    expect(html.match(/rounded-control/g)).toHaveLength(2);
    expect(html).toContain("Same commands");
    expect(html.split("Same commands")[0]).toContain("text-warn-ink");
  });
  it("sizes a bar against the column's largest, and always says the number", () => {
    expect(draw({ format: "bar" }, { f: "487" }, undefined, 487)).toContain("width:100%");
    expect(draw({ format: "bar" }, { f: "2" }, undefined, 487)).toContain("width:2%");
    expect(draw({ format: "bar" }, { f: "1200" }, undefined, 1200)).toContain("1.2K");
    // Without a column to compare with (a stat), just the number.
    expect(draw({ format: "bar" }, { f: "15" })).toBe("<span class=\"inline-flex items-center gap-2\"><span>15</span></span>");
  });
});

describe("Value with control characters", () => {
  it("shows an escape sequence or a right-to-left override instead of acting on it", () => {
    expect(draw({}, { f: "\u001b[2J\u202eevil" })).toBe("\\x1b[2J\\u202eevil");
    expect(draw({ format: "badge" }, { f: "ro\u200bot" })).toContain("ro\\u200bot");
  });
});

describe("cappedWords", () => {
  it("says how many a capped table leaves out, when it knows", () => {
    expect(cappedWords(200, 828)).toMatch(/^Showing the first 200 of 828\./);
    expect(cappedWords(200, NaN)).toMatch(/^Showing only the first 200\./);
    expect(cappedWords(200, 200)).toMatch(/^Showing only the first 200\./);
  });
});
