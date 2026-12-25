import { describe, expect, it } from "vitest";
import { anchor, change, visible, duration, emptyVars, fillLink, formatValue, legend, substitute } from "./format";
import { parseLogLines } from "./api";
import { step } from "./time";

describe("formatValue", () => {
  it("formats units", () => {
    expect(formatValue(1536, "bytes")).toBe("1.5 KiB");
    expect(formatValue(0.423, "percentunit")).toBe("42%");
    expect(formatValue(7.25, "percent")).toBe("7.3%");
    expect(formatValue(12_500, "short")).toBe("12.5K");
    expect(formatValue(0.25, "seconds")).toBe("250ms");
    expect(formatValue(null)).toBe("–");
  });
});

describe("duration", () => {
  it("uses the two largest units", () => {
    expect(duration(90)).toBe("1m 30s");
    expect(duration(3 * 3600 + 120)).toBe("3h 2m");
    expect(duration(3 * 86400)).toBe("3d");
  });
});

describe("legend", () => {
  it("fills templates", () => {
    expect(legend("{{pod}} on {{k8s.node.name}}", { pod: "a", "k8s.node.name": "n1" })).toBe("a on n1");
  });
  it("falls back to the labels", () => {
    expect(legend(undefined, { __name__: "up", job: "x" })).toBe('up{job="x"}');
  });
});

describe("substitute", () => {
  it("replaces known variables and escapes quotes", () => {
    expect(substitute('up{node="$node"} $other', { node: 'a"b' })).toBe('up{node="a\\"b"} $other');
  });
});

describe("parseLogLines", () => {
  it("skips partial lines", () => {
    expect(parseLogLines('{"_msg":"a"}\n{"_msg":\n')).toEqual([{ _msg: "a" }]);
  });
});

describe("step", () => {
  it("gives about 240 points", () => {
    expect(step(3600)).toBe(15);
    expect(step(24 * 3600)).toBe(600);
  });
});

import { groups, needsAttention } from "../pages/Overview";
import type { Host } from "./api";

describe("host groups", () => {
  const h = (name: string, kind: Host["kind"], cluster?: string, state: Host["state"] = "ready"): Host => ({ name, kind, cluster, state, pods: 0 });
  it("puts nodes under clusters and servers last", () => {
    const g = groups([h("nas", "server"), h("pi", "kubernetes", "homelab"), h("gpu", "kubernetes"), h("edge", "kubernetes", "garage")]);
    expect(g.map((x) => x.title)).toEqual(["Kubernetes", "Kubernetes · garage", "Kubernetes · homelab", "Servers"]);
  });
  it("does not alarm on hosts a power manager put to sleep", () => {
    expect(needsAttention(h("gpu", "kubernetes", "", "asleep"))).toBe(false);
    expect(needsAttention(h("pi", "kubernetes", "", "off"))).toBe(false);
    expect(needsAttention(h("nas", "server", "", "unreachable"))).toBe(true);
    expect(needsAttention(h("pi", "kubernetes", "", "maintenance"))).toBe(false);
  });
});

import { stateNote, untilNote } from "../components/HostTiles";

describe("state notes", () => {
  const now = new Date(2026, 2, 2, 9, 0);
  it("says when maintenance ends", () => {
    expect(untilNote(undefined, now)).toBe("until cleared");
    expect(untilNote(new Date(2026, 2, 2, 14, 30).toISOString(), now)).toMatch(/^until \d/);
    expect(untilNote(new Date(2026, 2, 6, 9, 0).toISOString(), now)).toMatch(/^until \D+ \d/);
  });
  it("explains a host that isn't ready", () => {
    const host: Host = { name: "pi", kind: "kubernetes", state: "maintenance", reason: "new SD card", pods: 0 };
    expect(stateNote(host)).toBe("new SD card, until cleared");
    expect(stateNote({ ...host, state: "asleep", reason: undefined })).toBe("Suspended to save power");
  });
});

import { podHealth } from "../components/PodTable";

describe("podHealth", () => {
  const pod = { namespace: "a", name: "p", phase: "Running", ready: 1, containers: 1, restarts: 0 };
  it("rates pods", () => {
    expect(podHealth(pod)).toBe("good");
    expect(podHealth({ ...pod, ready: 0 })).toBe("warn");
    expect(podHealth({ ...pod, reason: "CrashLoopBackOff" })).toBe("bad");
    expect(podHealth({ ...pod, phase: "Succeeded", ready: 0 })).toBe("done");
  });
});

import { worst } from "../pages/AlertsPage";
import type { Alert } from "./api";

describe("worst", () => {
  const a = (severity: Alert["severity"], silenced = false): Alert => ({
    id: severity,
    rule: "r",
    summary: "",
    severity,
    state: "firing",
    since: "",
    silenced,
  });
  it("picks the loudest alert that isn't silenced", () => {
    expect(worst([])).toBe("none");
    expect(worst([a("info"), a("warn")])).toBe("warn");
    expect(worst([a("page", true), a("info")])).toBe("info");
    expect(worst([{ ...a("page"), acked: "2026-01-01T00:00:00Z" }])).toBe("none");
  });
});

describe("fillLink", () => {
  it("fills and encodes fields", () => {
    expect(fillLink("?session={session}", { session: "ab 12&x" })).toBe("?session=ab%2012%26x");
    expect(fillLink("/d/x?h={host.name}", { "host.name": "web" })).toBe("/d/x?h=web");
  });
  it("gives nothing when a field is missing or the link leaves the site", () => {
    expect(fillLink("?session={session}", {})).toBeUndefined();
    expect(fillLink("{u}", { u: "javascript:alert(1)" })).toBeUndefined();
    expect(fillLink("/{u}", { u: "/evil.example" })).toBe("/%2Fevil.example");
    expect(fillLink("//evil.example/{u}", { u: "x" })).toBeUndefined();
  });
});

describe("emptyVars", () => {
  it("lists only the empty variables a query uses", () => {
    expect(emptyVars('session:"$session"* host:$host', { session: "", host: "", sessions: "" })).toEqual(["session", "host"]);
    expect(emptyVars("session:$session", { session: "ab12" })).toEqual([]);
    expect(emptyVars("x:$sessionid", { session: "" })).toEqual([]);
  });
});

describe("dashboard checks and built-in variables", () => {
  it("compares a check's number with its limits", async () => {
    const { outOfBounds } = await import("./format");
    expect(outOfBounds(0, { below: 1 })).toBe(true);
    expect(outOfBounds(1, { below: 1 })).toBe(false);
    expect(outOfBounds(0, { above: 0 })).toBe(false);
    expect(outOfBounds(1, { above: 0 })).toBe(true);
  });
  it("fills in the page's range", async () => {
    const { builtins, substitute } = await import("./format");
    expect(substitute("increase(x[$__range])", builtins(3600))).toBe("increase(x[3600s])");
  });
  it("says how long ago in words", async () => {
    const { agoWords } = await import("./format");
    const now = Date.parse("2026-01-01T12:00:00Z");
    expect(agoWords("2026-01-01T11:59:30Z", now)).toBe("just now");
    expect(agoWords("2026-01-01T09:00:00Z", now)).toBe("3h ago");
    expect(agoWords("nonsense", now)).toBe("");
  });
});

it("writes pauses", async () => {
  const { pause } = await import("./format");
  expect([0, 547, 5000, 5300, 69_600, 82_000].map(pause)).toEqual(["+0.0s", "+0.5s", "+5s", "+5.3s", "+1m 10s", "+1m 22s"]);
});

describe("anchor", () => {
  it("uses a section's own id", () => {
    expect(anchor({ id: "health", title: "How it's doing" })).toBe("health");
  });
  it("makes one from the title otherwise, kept apart from ids people write", () => {
    expect(anchor({ title: "Where they come from" })).toBe("s-where-they-come-from");
    expect(anchor({ title: "Café & <b>bar</b>" })).toBe("s-cafe-b-bar-b");
    expect(anchor({ title: "???" })).toBe("s-section");
  });
});

describe("visible", () => {
  it("shows terminal controls as escapes", () => {
    expect(visible("\u001b[31mred\u001b[0m")).toBe("\\x1b[31mred\\x1b[0m");
    expect(visible("a\u0000b\u007fc\u009bd")).toBe("a\\x00b\\x7fc\\x9bd");
  });
  it("shows reordering and invisible characters", () => {
    expect(visible("file\u202egnp.exe")).toBe("file\\u202egnp.exe");
    expect(visible("ro\u200bot\ufeff")).toBe("ro\\u200bot\\ufeff");
  });
  it("keeps tabs, newlines and ordinary text, and shows a lone carriage return", () => {
    expect(visible("a\tb\r\nc")).toBe("a\tb\nc");
    expect(visible("50%\rdone")).toBe("50%\\rdone");
    expect(visible("ls -la /tmp ü 日本")).toBe("ls -la /tmp ü 日本");
  });
});

describe("change", () => {
  it("says which way a number moved, by how much", () => {
    expect(change(120, 100)).toEqual({ dir: "up", words: "up 20%" });
    expect(change(97, 100)).toEqual({ dir: "down", words: "down 3.0%" });
    expect(change(5, 5)).toEqual({ dir: "same", words: "no change" });
    expect(change(4, 0)).toEqual({ dir: "up", words: "up from 0" });
    expect(change(100001, 100000)).toEqual({ dir: "up", words: "up 1" });
    expect(change(NaN, 1)).toBeUndefined();
  });
});
