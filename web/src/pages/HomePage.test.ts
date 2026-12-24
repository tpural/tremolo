import { describe, expect, it } from "vitest";
import type { Alert, Host } from "../lib/api";
import { needsAction, verdict } from "./HomePage";

const alert = (over: Partial<Alert>): Alert => ({ id: "a", rule: "r", summary: "Disk full", severity: "warn", state: "firing", since: "", silenced: false, ...over });
const host = (name: string, state: Host["state"]) => ({ name, state }) as Host;

describe("Home verdict", () => {
  it("is all quiet when nothing needs a person", () => {
    const v = verdict({ alerts: [alert({ acked: "x" }), alert({ state: "pending" })], hosts: [host("a", "ready")], dashboards: [], loading: false });
    expect([v.level, v.title]).toEqual(["good", "All quiet"]);
  });

  it("rolls up alerts, hosts and dashboards, worst first", () => {
    const v = verdict({
      alerts: [alert({ severity: "warn" })],
      hosts: [host("gpu01", "unreachable")],
      dashboards: [{ title: "TuringTrap", v: { level: "warn", text: "Records were lost", checked: true, loading: false } }],
      loading: false,
    });
    expect(v.level).toBe("bad");
    expect(v.title).toBe("3 things need a look");
    expect(v.parts).toEqual(["1 alert needs action", "1 host down", "TuringTrap: Records were lost"]);
  });

  it("leaves info alerts out of the banner", () => {
    expect(verdict({ alerts: [alert({ severity: "info" })], hosts: [], dashboards: [], loading: false }).level).toBe("good");
  });

  it("counts only alerts nobody has in hand", () => {
    expect([alert({}), alert({ silenced: true }), alert({ maintenance: "m" }), alert({ acked: "t" })].map(needsAction)).toEqual([true, false, false, false]);
  });
});
