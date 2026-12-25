import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HelpPopover } from "./HelpPopover";

describe("HelpPopover", () => {
  it("is a named button that opens its explanation as a popover", () => {
    const html = renderToStaticMarkup(<HelpPopover text="Counted from the log lines." label="Connections" />);
    expect(html).toContain('aria-label="About Connections"');
    const target = /popovertarget="([^"]+)"/i.exec(html)?.[1];
    expect(target).toBeTruthy();
    expect(html).toContain(`id="${target}"`);
    expect(html).toContain('popover="auto"');
    expect(html).toContain("Counted from the log lines.");
  });

  it("shows hostile text as text", () => {
    expect(renderToStaticMarkup(<HelpPopover text="<img src=x onerror=alert(1)>" label="x" />)).not.toContain("<img");
  });
});
