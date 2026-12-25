import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChangeNote, Sparkline } from "./StatExtras";

describe("ChangeNote", () => {
  it("says the change and the period it's against", () => {
    const html = renderToStaticMarkup(<ChangeNote now={120} before={100} rangeSeconds={7 * 86400} />);
    expect(html).toContain("up 20%");
    expect(html).toContain("vs previous 7d");
    expect(renderToStaticMarkup(<ChangeNote now={1} before={2} rangeSeconds={3600} ago />)).toContain("vs 1h ago");
  });
  it("shows nothing without a number before", () => {
    expect(renderToStaticMarkup(<ChangeNote now={1} rangeSeconds={3600} />)).toBe("");
  });
});

describe("Sparkline", () => {
  it("draws a line, breaking at gaps", () => {
    const html = renderToStaticMarkup(<Sparkline values={[1, 2, null, 3, 4]} label="Connections over 7d" />);
    expect(html).toContain('aria-label="Connections over 7d"');
    expect((html.match(/M/g) ?? []).length).toBe(2);
  });
  it("needs two points", () => {
    expect(renderToStaticMarkup(<Sparkline values={[5]} label="x" />)).toBe("");
  });
});
