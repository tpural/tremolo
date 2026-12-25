import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Alert } from "../lib/api";
import { StateStrip } from "./StateStrip";

const at = (m: number) => new Date(Date.UTC(2026, 11, 25, 0, m)).toISOString();
const alert = (a: Partial<Alert> & { resolved?: string }) =>
  ({ id: "1", rule: "r", summary: "s", severity: "warn", state: "firing", silenced: false, since: at(0), ...a }) as Alert & { resolved?: string };

describe("StateStrip", () => {
  it("names and times each stretch in words", () => {
    const html = renderToStaticMarkup(<StateStrip alert={alert({ firingSince: at(5), acked: at(20), resolved: at(50) })} />);
    for (const word of ["Pending", "Firing", "Acknowledged", "Resolved"]) expect(html).toContain(word);
    expect(html).not.toContain("so far");
  });

  it("says the last stretch is still going", () => {
    const html = renderToStaticMarkup(<StateStrip alert={alert({ firingSince: at(5) })} now={Date.parse(at(35))} />);
    expect(html).toContain("so far");
    expect(html).not.toContain("Resolved");
  });
});
