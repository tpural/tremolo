import { describe, expect, it } from "vitest";
import { backoff, follow, initialLive, liveURL, MAX_LINES, parseSSE, reduceLive, type SSEvent, type Stream } from "./liveStream";

const conn = (key: string, start: string, fields: Record<string, string> = {}) => ({ key, start, last: start, started: true, fields, lines: 1 });
const ev = (event: string, data: unknown): SSEvent => ({ event, data: JSON.stringify(data) });

describe("parseSSE", () => {
  it("reads whole events, skips heartbeats and keeps the rest", () => {
    const { events, rest } = parseSSE('retry: 5000\n\n: ping\n\nevent: update\ndata: {"a":1}\n\nevent: status\r\ndata: {"st');
    expect(events).toEqual([{ event: "update", data: '{"a":1}' }]);
    expect(rest).toBe('event: status\ndata: {"st');
    expect(parseSSE(rest + 'atus":"live"}\n\n').events).toEqual([{ event: "status", data: '{"status":"live"}' }]);
  });
  it("joins data lines", () => {
    expect(parseSSE("data: a\ndata: b\n\n").events).toEqual([{ event: "message", data: "a\nb" }]);
  });
});

describe("reduceLive", () => {
  const snap = ev("snapshot", {
    status: "live",
    conns: [conn("a", "2026-01-01T10:00:00Z"), conn("b", "2026-01-01T11:00:00Z")],
    lines: [
      { time: "2026-01-01T10:00:00Z", key: "a", fields: { type: "session_start" } },
      { time: "2026-01-01T11:00:00Z", key: "b", fields: { type: "session_start" } },
    ],
    idle: 600,
    window: 3600,
  });

  it("starts from a snapshot, newest first, lighting nothing up", () => {
    const s = reduceLive(initialLive, snap, 1000);
    expect(s.ready).toBe(true);
    expect(s.conns.map((c) => c.key)).toEqual(["b", "a"]);
    expect(s.lines.map((l) => l.key)).toEqual(["b", "a"]);
    expect(Object.values(s.arrived)).toEqual([0, 0]);
    expect(s.lines.every((l) => l.at === 0)).toBe(true);
  });

  it("applies updates: new and changed connections, gone ones and new lines", () => {
    let s = reduceLive(initialLive, snap, 1000);
    s = reduceLive(
      s,
      ev("update", {
        conns: [conn("c", "2026-01-01T12:00:00Z", { src_ip: "192.0.2.1" }), { ...conn("a", "2026-01-01T10:00:00Z"), lines: 5 }],
        gone: ["b"],
        lines: [
          { time: "2026-01-01T12:00:00Z", key: "c", fields: { type: "session_start" } },
          { time: "2026-01-01T12:00:01Z", key: "a", fields: { type: "command", line: "id" } },
        ],
        dropped: 3,
      }),
      5000,
    );
    expect(s.conns.map((c) => c.key)).toEqual(["c", "a"]);
    expect(s.conns[1].lines).toBe(5);
    expect(s.arrived).toEqual({ a: 0, c: 5000 });
    expect(s.lines.map((l) => l.fields.type)).toEqual(["command", "session_start", "session_start", "session_start"]);
    expect(s.lines[0].at).toBe(5000);
    expect(new Set(s.lines.map((l) => l.id)).size).toBe(4);
    expect(s.dropped).toBe(3);
  });

  it("lights up only connections active just now, not those read from the window", () => {
    const now = Date.parse("2026-01-01T12:00:10Z");
    let s = reduceLive(initialLive, ev("snapshot", { status: "connecting", conns: [], lines: [] }), now);
    s = reduceLive(
      s,
      ev("snapshot", { status: "live", conns: [conn("old", "2026-01-01T11:00:00Z"), conn("new", "2026-01-01T12:00:05Z")], lines: [] }),
      now,
    );
    expect(s.arrived).toEqual({ old: 0, new: now });
  });

  it("keeps at most MAX_LINES lines", () => {
    let s = reduceLive(initialLive, snap, 0);
    const lines = Array.from({ length: MAX_LINES + 20 }, (_, i) => ({ time: "2026-01-01T12:00:00Z", fields: { n: String(i) } }));
    s = reduceLive(s, ev("update", { lines }), 1);
    expect(s.lines).toHaveLength(MAX_LINES);
    expect(s.lines[0].fields.n).toBe(String(MAX_LINES + 19));
  });

  it("ignores broken or unexpected events", () => {
    const s = reduceLive(initialLive, snap, 0);
    expect(reduceLive(s, { event: "update", data: "{nope" })).toBe(s);
    expect(reduceLive(s, ev("status", { status: "<b>owned</b>" }))).toBe(s);
    expect(reduceLive(s, ev("mystery", {}))).toBe(s);
    const odd = reduceLive(s, ev("update", { conns: [{ key: "x", start: "t", last: "t", fields: { a: 1 } }], lines: [{ time: 5, fields: {} }] }));
    expect(odd.conns.map((c) => c.key)).toEqual(["b", "a"]);
    expect(odd.lines).toHaveLength(2);
  });
});

describe("backoff", () => {
  it("doubles up to 30s with jitter", () => {
    expect(backoff(0, () => 0)).toBe(500);
    expect(backoff(0, () => 1)).toBe(1000);
    expect(backoff(3, () => 1)).toBe(8000);
    expect(backoff(20, () => 1)).toBe(30000);
  });
});

describe("liveURL", () => {
  it("names the panel and passes the page's variables, encoded", () => {
    expect(liveURL("ssh sensor", "Now / here", { session: 'a"b', kind: "cmd" })).toBe(
      "/api/dashboards/ssh%20sensor/live/Now%20%2F%20here?var-session=a%22b&var-kind=cmd",
    );
    expect(liveURL("d", "p", {})).toBe("/api/dashboards/d/live/p");
  });
});

/** sse is a streaming response of the given events. */
function sse(...frames: string[]) {
  return new Response(
    new ReadableStream({
      start(c) {
        for (const f of frames) c.enqueue(new TextEncoder().encode(f));
        c.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

function harness(responses: (() => Response | Promise<Response>)[]) {
  const streams: Stream[] = [];
  const events: string[] = [];
  const waits: number[] = [];
  const ctl = new AbortController();
  let calls = 0;
  const deps = {
    fetch: (async () => {
      const r = responses[calls++];
      if (!r) {
        ctl.abort();
        throw new Error("done");
      }
      return r();
    }) as typeof fetch,
    sleep: async (ms: number) => {
      waits.push(ms);
    },
    random: () => 1,
    now: () => 0,
  };
  const run = follow("/x", { onEvent: (e) => events.push(e.event), onStream: (s) => streams.push(s) }, ctl.signal, deps);
  return { run, streams, events, waits, calls: () => calls };
}

describe("follow", () => {
  it("opens again at once when the server renews the stream", async () => {
    const h = harness([
      () => sse('event: snapshot\ndata: {}\n\n', 'event: bye\ndata: {"reason":"renew"}\n\n'),
      () => sse('event: snapshot\ndata: {}\n\n: ping\n\nevent: update\ndata: {}\n\n'),
    ]);
    await h.run;
    expect(h.events).toEqual(["snapshot", "snapshot", "update"]);
    // Only the second stream's plain end waited, from the first step.
    expect(h.waits).toEqual([1000]);
  });

  it("backs off when busy, as long as Retry-After asks, and stops on errors that won't pass", async () => {
    const h = harness([
      () => new Response(JSON.stringify({ error: "too many" }), { status: 429, headers: { "Retry-After": "30" } }),
      () => {
        throw new TypeError("network");
      },
      () => new Response(JSON.stringify({ error: "no such live panel" }), { status: 404 }),
    ]);
    await h.run;
    expect(h.waits).toEqual([30000, 2000]);
    expect(h.streams.at(-1)).toEqual({ phase: "stopped", error: "no such live panel" });
    expect(h.streams).toContainEqual({ phase: "waiting", retryAt: 30000, error: "too many" });
    expect(h.calls()).toBe(3);
  });

  it("asks to sign in again when the session ended", async () => {
    const h = harness([() => new Response("{}", { status: 401 })]);
    await h.run;
    expect(h.streams.at(-1)).toEqual({ phase: "stopped", error: "Sign in again to see this live." });
  });
});
