import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Panel } from "../lib/api";
import { initialLive, reduceLive, type LiveState, type Stream } from "../lib/liveStream";
import { LiveView, type Paused } from "./LivePanel";

const panel: Panel = {
  title: "Now",
  type: "live",
  query: "service.name:=ssh-sensor",
  width: 12,
  link: "?session={session}",
  live: {
    key: "session",
    type: "type",
    columns: [
      { field: "src_ip", title: "Address" },
      { field: "src_ip", title: "Country", format: "country" },
      { field: "line", title: "Last command" },
    ],
    feed: ["type", "line"],
  },
};

const now = Date.parse("2026-01-01T12:00:30Z");

const state: LiveState = reduceLive(
  reduceLive(initialLive, {
    event: "snapshot",
    data: JSON.stringify({
      status: "live",
      idle: 600,
      window: 3600,
      conns: [
        {
          key: "6f0c1d2e-0000-4000-8000-000000000001",
          start: "2026-01-01T12:00:00Z",
          last: "2026-01-01T12:00:28Z",
          started: true,
          fields: { src_ip: "203.0.113.9", line: "<img src=x onerror=alert(1)>", type: "command" },
          lines: 3,
        },
      ],
      lines: [{ time: "2026-01-01T12:00:28Z", key: "6f0c1d2e-0000-4000-8000-000000000001", fields: { type: "command", line: "<script>x</script>", session: "javascript:alert(1)" } }],
    }),
  }),
  {
    event: "update",
    data: JSON.stringify({
      conns: [{ key: "k2", start: "2026-01-01T11:00:00Z", last: "2026-01-01T11:50:00Z", started: false, fields: { src_ip: "198.51.100.4" }, lines: 1 }],
      lines: [{ time: "2026-01-01T12:00:29Z", key: "k2", fields: { type: "auth_attempt" } }],
    }),
  },
  now - 1000,
);

function draw(over: Partial<{ state: LiveState; link: Stream; paused: Paused; pending: number; panel: Panel; busy: boolean }> = {}) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/d/x?range=7d"]}>
      <LiveView
        panel={over.panel ?? panel}
        state={over.state ?? state}
        link={over.link ?? { phase: "open" }}
        now={now}
        paused={over.paused ?? null}
        pending={over.pending ?? 0}
        countries={{ "203.0.113.9": "FR" }}
        busy={over.busy}
        href={(to) => `${to}&range=7d`}
      />
    </MemoryRouter>,
  );
}

describe("LiveView", () => {
  const html = draw();

  it("lists who is connected, with columns, duration and how long they've been quiet", () => {
    expect(html).toContain("2 connected");
    expect(html).toContain("6f0c1d2e");
    expect(html).toContain("203.0.113.9");
    expect(html).toContain("France");
    expect(html).toContain("for 30s");
    expect(html).toContain("active now");
    // Seen only part way through: at least the window.
    expect(html).toContain("for over 1h");
    expect(html).toContain("quiet 10m 30s");
  });

  it("shows attacker text as text, and links only from the panel's template, encoded", () => {
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="/d/x?session=6f0c1d2e-0000-4000-8000-000000000001&amp;range=7d"');
    expect(html).toContain('href="/d/x?session=javascript%3Aalert(1)&amp;range=7d"');
  });

  it("writes control and invisible characters as escapes, in the feed, the key and the columns", () => {
    const sneaky = reduceLive(initialLive, {
      event: "snapshot",
      data: JSON.stringify({
        status: "live",
        idle: 600,
        window: 3600,
        conns: [{ key: "k\u202ex", start: "2026-01-01T12:00:00Z", last: "2026-01-01T12:00:28Z", started: true, fields: { line: "ls\u001b[2J" }, lines: 1 }],
        lines: [{ time: "2026-01-01T12:00:28Z", key: "k\u202ex", fields: { type: "command", line: "rm\u0007 -rf\u200b" } }],
      }),
    });
    const out = draw({ state: sneaky });
    expect(out).not.toMatch(/[\u0007\u001b\u200b\u202e]/);
    expect(out).toContain("rm\\x07 -rf\\u200b");
    expect(out).toContain("k\\u202ex");
    expect(out).toContain("ls\\x1b[2J");
  });

  it("lights up what just arrived, only with motion allowed for the fade", () => {
    // k2's new line; k2 itself has been quiet for minutes, so it isn't lit as new.
    expect(html.match(/bg-accent\/10/g)).toHaveLength(1);
    expect(html).toContain("motion-safe:transition-colors");
  });

  it("says how the stream is, politely and without reading out every line", () => {
    expect(html).toContain('role="status"');
    expect(html).toContain(">Live<");
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/aria-live/g)).toHaveLength(1);
    expect(draw({ link: { phase: "waiting", retryAt: now + 4000 } })).toContain("Reconnecting in 4s");
    expect(draw({ paused: "pointer", pending: 3 })).toContain("Paused while pointing at it · 3 new");
    expect(draw({ paused: "held" })).toContain('aria-pressed="true"');
    expect(draw({ link: { phase: "hidden" } })).toContain("Paused while this tab is hidden");
    expect(draw({ state: { ...state, status: "polling" } })).toContain("checked every few seconds");
    expect(draw({ link: { phase: "stopped", error: "no such live panel" } })).toContain("no such live panel");
  });

  it("keeps its size while loading and when empty", () => {
    expect(draw({ state: initialLive })).toContain("h-72 animate-pulse");
    const empty = draw({ state: { ...state, conns: [], lines: [] }, panel: { ...panel, empty: "Nobody here." } });
    expect(empty).toContain("Nobody here.");
    expect(empty.match(/h-72/g)).toHaveLength(2);
  });

  it("offers a way back to the newest when scrolled away", () => {
    expect(html).not.toContain("Jump to latest");
    const away = draw({ paused: "scrolled", pending: 4 });
    expect(away).toContain("Jump to latest (4 new)");
    expect(away).toContain("Paused while scrolled · 4 new");
  });

  it("marks the lists busy while a batch is applied", () => {
    expect(html).toContain('aria-busy="false"');
    expect(draw({ busy: true }).match(/aria-busy="true"/g)).toHaveLength(2);
  });

  it("says when lines were skipped", () => {
    expect(draw({ state: { ...state, dropped: 1200 } })).toContain("1,200 lines skipped");
  });
});
