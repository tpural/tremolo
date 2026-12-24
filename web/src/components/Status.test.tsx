import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusIcon, worst } from "./Status";

describe("status", () => {
  it("rolls a group up to its most serious member", () => {
    expect(worst(["good", "warn", "info"])).toBe("warn");
    expect(worst(["good", "unknown"])).toBe("unknown");
    expect(worst(["bad", "warn"])).toBe("bad");
    expect(worst([])).toBe("good");
  });

  it("names the level for screen readers", () => {
    expect(renderToStaticMarkup(<StatusIcon level="bad" label="Above 90%" />)).toContain('aria-label="Above 90%"');
    expect(renderToStaticMarkup(<StatusIcon level="warn" />)).toContain('aria-label="Warning"');
  });
});
