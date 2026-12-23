import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Pause, Play } from "lucide-react";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api, type Column, type Panel as PanelSpec } from "../lib/api";
import { duration, fillLink, visible } from "../lib/format";
import { useKeep } from "../lib/hooks";
import {
  clock,
  follow,
  initialLive,
  liveURL,
  reduceLive,
  shortKey,
  type LiveConn,
  type LiveState,
  type SSEvent,
  type Stream,
} from "../lib/liveStream";
import { Value } from "./LogPanels";
import { badgeTone } from "./ui";

/**
 * A live panel: who is connected now, and a feed of the newest lines, as the
 * server streams them. Values come from log lines anyone may have written,
 * so they are drawn as text only, and links only come from the panel's
 * templates.
 */

/** How long a hidden tab keeps its stream, so a forgotten one gives its place back. */
const HIDDEN_GRACE = 60_000;
/** How long a new line or connection stays lit. */
const FRESH_MS = 2500;
/** How often the count of connections may be read out to screen readers. */
const ANNOUNCE_MS = 30_000;

export function LivePanel({ dashboard, panel, vars }: { dashboard: string; panel: PanelSpec; vars: Record<string, string> }) {
  const { state, link, busy } = useLiveStream(liveURL(dashboard, panel.title, vars));
  const now = useNow(1000);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [held, setHeld] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const paused = held ? "held" : scrolled ? "scrolled" : hovered || focused ? "pointer" : null;
  // While paused the panel shows what it had, so nothing moves under the reader.
  const frozen = useRef(state);
  if (!paused) frozen.current = state;
  const view = paused ? frozen.current : state;
  const pending = paused ? Math.max(0, state.nextId - frozen.current.nextId) : 0;
  const countries = useCountries(panel.live?.columns ?? [], view.conns);
  const keep = useKeep();
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <LiveView
        panel={panel}
        state={view}
        link={link}
        now={now}
        paused={paused}
        pending={pending}
        countries={countries}
        busy={busy}
        onHold={() => setHeld((h) => !h)}
        onScrolled={setScrolled}
        href={(to) => keep(to)}
      />
    </div>
  );
}

/** Why the panel is paused: the Pause button, a list scrolled away from the top, or pointing at it. */
export type Paused = "held" | "scrolled" | "pointer" | null;

interface ViewProps {
  panel: PanelSpec;
  state: LiveState;
  link: Stream;
  now: number;
  paused: Paused;
  pending: number;
  countries?: Record<string, string>;
  /** A batch is being applied, so screen readers wait for it. */
  busy?: boolean;
  onHold?: () => void;
  /** onScrolled says whether the reader has scrolled a list away from its newest items. */
  onScrolled?: (away: boolean) => void;
  /** href keeps the page's range and choices in a link. */
  href?: (to: string) => string;
}

/** LiveView draws a live panel's state; LivePanel keeps it up to date. */
export function LiveView({ panel, state, link, now, paused, pending, countries, busy = false, onHold, onScrolled, href = (t) => t }: ViewProps) {
  const connsList = useRef<HTMLDivElement>(null);
  const feedList = useRef<HTMLDivElement>(null);
  const away = () => (connsList.current?.scrollTop ?? 0) > 4 || (feedList.current?.scrollTop ?? 0) > 4;
  const jump = () => {
    for (const el of [connsList.current, feedList.current]) el?.scrollTo({ top: 0 });
    onScrolled?.(false);
  };
  const live = panel.live!;
  const columns = live.columns ?? [];
  const feed = live.feed?.length ? live.feed : ["_msg"];
  const announce = useThrottled(state.ready ? `${state.conns.length} connected` : "", ANNOUNCE_MS, now);
  const open = (fields: Record<string, string>) => (panel.link ? fillLink(panel.link, fields) : undefined);
  const stale = link.phase !== "open" || state.status === "reconnecting" || state.status === "connecting";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <StatusPill link={link} status={state.status} paused={paused} pending={pending} now={now} />
        {state.ready && (
          <span className="text-muted tabular-nums">
            {state.conns.length} connected
            {state.dropped > 0 && ` · ${state.dropped.toLocaleString()} lines skipped as too many at once`}
          </span>
        )}
        {paused === "scrolled" && (
          <button
            type="button"
            onClick={jump}
            className="ml-auto inline-flex h-7 items-center gap-1 rounded-md bg-accent/12 px-2 text-xs font-medium text-accent hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
          >
            <ArrowUp className="size-3.5" aria-hidden />
            Jump to latest{pending ? ` (${pending} new)` : ""}
          </button>
        )}
        <button
          type="button"
          aria-pressed={paused === "held"}
          onClick={onHold}
          className={`${paused === "scrolled" ? "" : "ml-auto"} inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted hover:bg-panel-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none`}
        >
          {paused === "held" ? <Play className="size-3.5" aria-hidden /> : <Pause className="size-3.5" aria-hidden />}
          {paused === "held" ? "Resume" : "Pause"}
        </button>
        <span className="sr-only" aria-live="polite" aria-atomic="true" aria-busy={busy}>
          {announce}
        </span>
      </div>
      {link.phase === "stopped" ? (
        <p className="py-6 text-center text-xs text-bad">{link.error}</p>
      ) : !state.ready || (state.status === "connecting" && !state.conns.length && !state.lines.length) ? (
        <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="h-72 animate-pulse rounded-lg bg-panel-2" />
          <div className="h-72 animate-pulse rounded-lg bg-panel-2" />
        </div>
      ) : (
        <div className={`grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] ${stale ? "opacity-70" : ""}`} aria-busy={busy}>
          <div className="min-w-0">
            <h4 className="mb-1 text-xs font-medium text-muted">Connections</h4>
            <div
              ref={connsList}
              onScroll={() => onScrolled?.(away())}
              className="h-72 overflow-auto rounded-lg border border-line"
              tabIndex={0}
              aria-label="Connections"
            >
              {state.conns.length === 0 ? (
                <p className="px-3 py-10 text-center text-sm text-muted">{panel.empty ?? "Nobody is connected."}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {state.conns.map((c) => (
                    <ConnRow
                      key={c.key}
                      conn={c}
                      columns={columns}
                      countries={countries}
                      now={now}
                      fresh={now - (state.arrived[c.key] ?? 0) < FRESH_MS}
                      to={open({ ...c.fields, [live.key]: c.key })}
                      href={href}
                      window={state.window}
                    />
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className="min-w-0">
            <h4 className="mb-1 text-xs font-medium text-muted">Latest lines</h4>
            <div
              ref={feedList}
              onScroll={() => onScrolled?.(away())}
              className="h-72 overflow-auto rounded-lg border border-line"
              tabIndex={0}
              aria-label="Latest lines"
            >
              {state.lines.length === 0 ? (
                <p className="px-3 py-10 text-center text-sm text-muted">Nothing yet. New lines show here as they arrive.</p>
              ) : (
                <ol className="divide-y divide-line font-mono text-xs">
                  {state.lines.map((l) => {
                    const to = open(l.fields);
                    return (
                      <li
                        key={l.id}
                        className={`flex min-w-0 items-baseline gap-2 px-2.5 py-1.5 motion-safe:transition-colors motion-safe:duration-1000 ${now - l.at < FRESH_MS ? "bg-accent/10" : ""}`}
                      >
                        <time dateTime={l.time} className="shrink-0 text-muted tabular-nums">
                          {clock(l.time)}
                        </time>
                        <span className="min-w-0 flex-1 truncate" title={visible(feed.map((f) => l.fields[f]).filter(Boolean).join(" · "))}>
                          {feed.map((f, i) =>
                            l.fields[f] ? (
                              <span key={f} className={i === 0 ? "mr-1.5 font-semibold text-fg" : "mr-1.5 text-fg/90"}>
                                {visible(l.fields[f])}
                              </span>
                            ) : null,
                          )}
                        </span>
                        {to && (
                          <Link to={href(to)} className="shrink-0 font-sans text-accent hover:underline">
                            open
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ConnRow({
  conn: c,
  columns,
  countries,
  now,
  fresh,
  to,
  href,
  window,
}: {
  conn: LiveConn;
  columns: Column[];
  countries?: Record<string, string>;
  now: number;
  fresh: boolean;
  to?: string;
  href: (to: string) => string;
  window: number;
}) {
  const since = Math.max(0, (now - Date.parse(c.start)) / 1000);
  const quiet = Math.max(0, (now - Date.parse(c.last)) / 1000);
  const name = <span className="font-mono">{visible(shortKey(c.key))}</span>;
  const cell = (col: Column): ReactNode => {
    const value = <Value column={col} row={c.fields} countries={countries} />;
    const link = col.link && c.fields[col.field] ? fillLink(col.link, c.fields) : undefined;
    return link ? (
      <Link to={href(link)} className="text-accent hover:underline">
        {value}
      </Link>
    ) : (
      value
    );
  };
  return (
    <li className={`px-3 py-2 text-sm motion-safe:transition-colors motion-safe:duration-1000 ${fresh ? "bg-accent/10" : ""}`}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        {to ? (
          <Link to={href(to)} className="font-medium text-accent hover:underline" title={visible(c.key)}>
            {name}
          </Link>
        ) : (
          <span title={visible(c.key)}>{name}</span>
        )}
        <span className="text-xs text-muted tabular-nums" title={new Date(c.start).toLocaleString()}>
          {c.started ? "for " : "for over "}
          {duration(c.started ? Math.floor(since) : Math.max(Math.floor(since), window))}
        </span>
        <span className="ml-auto text-xs text-muted tabular-nums">{quiet < 5 ? "active now" : `quiet ${duration(Math.floor(quiet))}`}</span>
      </div>
      {columns.length > 0 && (
        <dl className="mt-0.5 flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-xs">
          {columns.map((col, i) => (
            <div key={i} className="flex min-w-0 max-w-full gap-1">
              <dt className="shrink-0 text-muted">{col.title}</dt>
              <dd className="min-w-0 truncate" title={visible(c.fields[col.field] ?? "")}>
                {cell(col)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

function StatusPill({ link, status, paused, pending, now }: { link: Stream; status: string; paused: Paused; pending: number; now: number }) {
  let tone = badgeTone.neutral;
  let dot = "bg-muted";
  let text: string;
  if (link.phase === "stopped") {
    text = "Stopped";
    tone = badgeTone.bad;
    dot = "bg-bad";
  } else if (link.phase === "hidden") {
    text = "Paused while this tab is hidden";
  } else if (link.phase === "waiting") {
    const secs = Math.max(0, Math.ceil((link.retryAt - now) / 1000));
    text = `Reconnecting${secs ? ` in ${secs}s` : "…"}${link.error ? ` (${link.error})` : ""}`;
    tone = badgeTone.warn;
    dot = "bg-warn";
  } else if (link.phase === "connecting" || status === "connecting") {
    text = "Connecting…";
  } else if (status === "reconnecting") {
    text = "Reconnecting to the logs…";
    tone = badgeTone.warn;
    dot = "bg-warn";
  } else if (paused) {
    const why = { held: "", pointer: " while pointing at it", scrolled: " while scrolled" }[paused];
    text = `Paused${why}${pending ? ` · ${pending} new` : ""}`;
    tone = badgeTone.info;
    dot = "bg-accent";
  } else {
    text = status === "polling" ? "Live, checked every few seconds" : "Live";
    tone = badgeTone.good;
    dot = "bg-good motion-safe:animate-pulse";
  }
  return (
    <span role="status" className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${tone}`}>
      <span className={`size-1.5 shrink-0 rounded-full ${dot}`} aria-hidden />
      <span className="truncate">{text}</span>
    </span>
  );
}

/** useLiveStream follows url, reconnecting with backoff, until it unmounts. */
export function useLiveStream(url: string): { state: LiveState; link: Stream; busy: boolean } {
  const [state, dispatch] = useReducer((s: LiveState, ev: SSEvent) => reduceLive(s, ev), initialLive);
  const [link, setLink] = useState<Stream>({ phase: "connecting" });
  // Busy from an event until the render that shows it is done.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (busy) setBusy(false);
  }, [state, busy]);
  const hidden = useHidden(HIDDEN_GRACE);
  useEffect(() => {
    if (hidden) {
      setLink({ phase: "hidden" });
      return;
    }
    const ctl = new AbortController();
    const onEvent = (ev: SSEvent) => {
      setBusy(true);
      dispatch(ev);
    };
    void follow(url, { onEvent, onStream: setLink }, ctl.signal);
    return () => ctl.abort();
  }, [url, hidden]);
  return { state, link, busy };
}

/** useNow is the time, updated every ms. */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** useHidden is true once the tab has been hidden for grace. */
function useHidden(grace: number): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (typeof document === "undefined") return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(t);
      if (document.visibilityState === "hidden") t = setTimeout(() => setHidden(true), grace);
      else setHidden(false);
    };
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, [grace]);
  return hidden;
}

/** useThrottled is value, changing at most once every ms, so screen readers aren't talked over. */
function useThrottled(value: string, ms: number, now: number): string {
  const [shown, setShown] = useState({ value, at: 0 });
  useEffect(() => {
    if (value !== shown.value && now - shown.at >= ms) setShown({ value, at: now });
  }, [value, now, ms, shown]);
  return shown.value;
}

/** useCountries looks up the addresses of the country columns, in one request. */
function useCountries(columns: Column[], conns: LiveConn[]): Record<string, string> | undefined {
  const fields = columns.filter((c) => c.format === "country").map((c) => c.field);
  const ips = [...new Set(conns.flatMap((c) => fields.map((f) => c.fields[f]).filter(Boolean)))].sort();
  const q = useQuery({
    queryKey: ["geo", ips],
    queryFn: ({ signal }) => api.countries(ips, signal),
    enabled: ips.length > 0,
    staleTime: Infinity,
    placeholderData: (prev) => prev,
  });
  return q.error ? {} : q.data;
}
