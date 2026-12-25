import { describe, expect, it } from "vitest";
import { stateSpans } from "./alertStates";

const at = (m: number) => new Date(Date.UTC(2026, 11, 25, 0, m)).toISOString();

describe("stateSpans", () => {
  it("follows an alert from pending to acknowledged to resolved", () => {
    const s = stateSpans({ since: at(0), firingSince: at(5), acked: at(20), resolved: at(50) });
    expect(s.map((x) => x.state)).toEqual(["pending", "firing", "acknowledged"]);
    expect(s.map((x) => (x.to! - x.from) / 60000)).toEqual([5, 15, 30]);
  });

  it("leaves the current stretch open while it lasts", () => {
    const s = stateSpans({ since: at(0), firingSince: at(5) });
    expect(s).toHaveLength(2);
    expect(s[1]).toMatchObject({ state: "firing", to: undefined });
    expect(stateSpans({ since: at(0) })).toEqual([{ state: "pending", from: Date.parse(at(0)), to: undefined }]);
  });

  it("drops a pending stretch of no length, and nonsense times", () => {
    expect(stateSpans({ since: at(5), firingSince: at(5), resolved: at(9) }).map((x) => x.state)).toEqual(["firing"]);
    expect(stateSpans({ since: "nonsense", firingSince: at(5), resolved: at(9) }).map((x) => x.state)).toEqual(["firing"]);
    // An acknowledgement without a firing time isn't placed.
    expect(stateSpans({ since: at(0), acked: at(3) }).map((x) => x.state)).toEqual(["pending"]);
  });
});
