/**
 * Live panels: the server-sent events of /api/dashboards/{id}/live/{panel},
 * read into the connections that are open now and a feed of the newest
 * lines. Every value in them comes from log lines, which anyone may have
 * written, so they are only ever shown as text.
 */

/** One connection: the lines with the same key. */
export interface LiveConn {
  key: string;
  start: string;
  last: string;
  /** Its start line was seen; without one it began before the panel's window. */
  started: boolean;
  fields: Record<string, string>;
  lines: number;
}

/** One log line, with only the panel's fields. */
export interface LiveLine {
  time: string;
  key?: string;
  fields: Record<string, string>;
}

/** A feed line as shown, with an id of its own and when it arrived. */
export interface FeedLine extends LiveLine {
  id: number;
  at: number;
}

/** What the server says about its upstream. */
export type FeedStatus = "connecting" | "live" | "polling" | "reconnecting";

export interface LiveState {
  status: FeedStatus;
  /** Newest start first. */
  conns: LiveConn[];
  /** Newest first. */
  lines: FeedLine[];
  /** When each connection was first seen here, by key, to light new ones up. */
  arrived: Record<string, number>;
  /** Lines the server skipped because there were too many at once. */
  dropped: number;
  /** Seconds. */
  idle: number;
  window: number;
  /** Set once the first snapshot is in. */
  ready: boolean;
  nextId: number;
}

/** The most feed lines kept. */
export const MAX_LINES = 100;

export const initialLive: LiveState = {
  status: "connecting",
  conns: [],
  lines: [],
  arrived: {},
  dropped: 0,
  idle: 0,
  window: 0,
  ready: false,
  nextId: 1,
};

export interface SSEvent {
  event: string;
  data: string;
}

/**
 * parseSSE reads the complete events in buf, returning them and what's left
 * for the next chunk. Comments (heartbeats) and fields other than event and
 * data are skipped.
 */
export function parseSSE(buf: string): { events: SSEvent[]; rest: string } {
  const events: SSEvent[] = [];
  const text = buf.replace(/\r\n?/g, "\n");
  const blocks = text.split("\n\n");
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const name = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (name === "event") event = value;
      else if (name === "data") data.push(value);
    }
    if (data.length) events.push({ event, data: data.join("\n") });
  }
  return { events, rest };
}

const byStart = (a: LiveConn, b: LiveConn) => Date.parse(b.start) - Date.parse(a.start) || a.key.localeCompare(b.key);

interface Snapshot {
  status: FeedStatus;
  conns: LiveConn[] | null;
  lines: LiveLine[] | null;
  idle: number;
  window: number;
}

interface Update {
  conns?: LiveConn[];
  gone?: string[];
  lines?: LiveLine[];
  dropped?: number;
}

const statuses: FeedStatus[] = ["connecting", "live", "polling", "reconnecting"];

/** reduceLive applies one event from the server. Unknown or broken events change nothing. */
export function reduceLive(state: LiveState, ev: SSEvent, now = Date.now()): LiveState {
  let data: unknown;
  try {
    data = JSON.parse(ev.data);
  } catch {
    return state;
  }
  if (!data || typeof data !== "object") return state;
  switch (ev.event) {
    case "snapshot": {
      const s = data as Snapshot;
      const conns = (s.conns ?? []).filter(isConn).sort(byStart);
      // The first snapshot lights nothing up; a later one, what wasn't there before and is active now.
      const arrived: Record<string, number> = {};
      for (const c of conns) arrived[c.key] = state.ready && !(c.key in state.arrived) && recent(c, now) ? now : (state.arrived[c.key] ?? 0);
      let nextId = state.nextId;
      const lines = (s.lines ?? [])
        .filter(isLine)
        .slice(-MAX_LINES)
        .reverse()
        .map((l) => ({ ...l, id: nextId++, at: 0 }));
      return {
        ...state,
        status: statuses.includes(s.status) ? s.status : state.status,
        conns,
        lines,
        arrived,
        idle: Number(s.idle) || 0,
        window: Number(s.window) || 0,
        ready: true,
        nextId,
      };
    }
    case "update": {
      const u = data as Update;
      const byKey = new Map(state.conns.map((c) => [c.key, c]));
      const arrived = { ...state.arrived };
      for (const key of u.gone ?? []) {
        byKey.delete(key);
        delete arrived[key];
      }
      for (const c of (u.conns ?? []).filter(isConn)) {
        if (!byKey.has(c.key)) arrived[c.key] = recent(c, now) ? now : 0;
        byKey.set(c.key, c);
      }
      let nextId = state.nextId;
      const fresh = (u.lines ?? [])
        .filter(isLine)
        .map((l) => ({ ...l, id: nextId++, at: now }))
        .reverse();
      return {
        ...state,
        conns: [...byKey.values()].sort(byStart),
        lines: fresh.length ? [...fresh, ...state.lines].slice(0, MAX_LINES) : state.lines,
        arrived,
        dropped: state.dropped + (Number(u.dropped) || 0),
        nextId,
      };
    }
    case "status": {
      const st = (data as { status?: FeedStatus }).status;
      return st && statuses.includes(st) ? { ...state, status: st } : state;
    }
  }
  return state;
}

/** FRESH_LINE is how recent a connection's newest line must be for it to be lit up as new. */
const FRESH_LINE = 30_000;

/** recent says a connection was active just now, rather than read from the window. */
function recent(c: LiveConn, now: number): boolean {
  return now - Date.parse(c.last) < FRESH_LINE;
}

function isRecord(v: unknown): v is Record<string, string> {
  return !!v && typeof v === "object" && Object.values(v).every((x) => typeof x === "string");
}

function isConn(c: LiveConn): boolean {
  return !!c && typeof c.key === "string" && typeof c.start === "string" && typeof c.last === "string" && isRecord(c.fields);
}

function isLine(l: LiveLine): boolean {
  return !!l && typeof l.time === "string" && isRecord(l.fields);
}

/** backoff is how long to wait before the attempt'th reconnect: doubling from 1s to 30s, with jitter. */
export function backoff(attempt: number, random = Math.random): number {
  const top = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
  return Math.round(top / 2 + (random() * top) / 2);
}

/** liveURL is the stream of a dashboard's live panel, with the page's variables. */
export function liveURL(dashboard: string, title: string, vars: Record<string, string>): string {
  const q = new URLSearchParams(Object.entries(vars).map(([k, v]) => [`var-${k}`, v]));
  const s = q.toString();
  return `/api/dashboards/${encodeURIComponent(dashboard)}/live/${encodeURIComponent(title)}${s ? `?${s}` : ""}`;
}

/** shortKey shortens a long id, such as a UUID, for a list. */
export function shortKey(key: string): string {
  return key.length > 12 ? key.slice(0, 8) : key;
}

/** clock writes a time as HH:MM:SS, local. */
export function clock(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  return t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** The stream's own state, apart from what the server says of its upstream. */
export type Stream =
  | { phase: "connecting" }
  | { phase: "open" }
  | { phase: "waiting"; retryAt: number; error?: string }
  | { phase: "stopped"; error: string }
  | { phase: "hidden" };

/** The most an event may grow to before the stream is given up on. */
const MAX_BUFFER = 2 << 20;

export interface FollowDeps {
  fetch: typeof fetch;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  random: () => number;
  now: () => number;
}

const realDeps: FollowDeps = { fetch: (...a) => fetch(...a), sleep, random: Math.random, now: Date.now };

/**
 * follow reads url's events until signal aborts. It opens the stream again
 * at once when the server ends it for its lifetime or for falling behind,
 * after a backoff when it fails or is busy (or as long as Retry-After says),
 * and gives up on errors that trying again won't fix, such as a panel that
 * isn't there or a sign-in that ended.
 */
export async function follow(
  url: string,
  on: { onEvent: (ev: SSEvent) => void; onStream: (s: Stream) => void },
  signal: AbortSignal,
  deps: FollowDeps = realDeps,
): Promise<void> {
  let attempt = 0;
  while (!signal.aborted) {
    let wait: number;
    on.onStream({ phase: "connecting" });
    try {
      const res = await deps.fetch(url, { signal, headers: { Accept: "text/event-stream" }, cache: "no-store" });
      if (!res.ok || !res.body) {
        const msg = await errorText(res);
        if (res.status !== 429 && res.status < 500) {
          on.onStream({ phase: "stopped", error: res.status === 401 ? "Sign in again to see this live." : msg });
          return;
        }
        wait = Math.max(backoff(attempt++, deps.random), retryAfter(res));
        on.onStream({ phase: "waiting", retryAt: deps.now() + wait, error: msg });
      } else {
        on.onStream({ phase: "open" });
        const reason = await readEvents(res.body, signal, (ev) => {
          if (ev.event === "snapshot") attempt = 0;
          on.onEvent(ev);
        });
        if (signal.aborted) return;
        if (reason === "renew" || reason === "slow") continue;
        wait = backoff(attempt++, deps.random);
        on.onStream({ phase: "waiting", retryAt: deps.now() + wait });
      }
    } catch {
      if (signal.aborted) return;
      wait = backoff(attempt++, deps.random);
      on.onStream({ phase: "waiting", retryAt: deps.now() + wait });
    }
    await deps.sleep(wait, signal);
  }
}

/** readEvents passes on a stream's events until it ends, returning the reason of a "bye". */
async function readEvents(body: NonNullable<Response["body"]>, signal: AbortSignal, onEvent: (ev: SSEvent) => void): Promise<string> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const stop = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", stop);
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return "";
      buf += value;
      const { events, rest } = parseSSE(buf);
      buf = rest;
      if (buf.length > MAX_BUFFER) throw new Error("event too large");
      for (const ev of events) {
        if (ev.event === "bye") {
          stop();
          try {
            return String(JSON.parse(ev.data).reason ?? "");
          } catch {
            return "";
          }
        }
        onEvent(ev);
      }
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    return String(JSON.parse(text).error ?? res.statusText);
  } catch {
    return text.slice(0, 200) || res.statusText || `error ${res.status}`;
  }
}

function retryAfter(res: Response): number {
  const s = Number(res.headers.get("Retry-After"));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 300) * 1000 : 0;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}
