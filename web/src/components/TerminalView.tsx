import { useState } from "react";
import type { LogEntry, TerminalFields } from "../lib/api";
import { duration, pause, visible } from "../lib/format";

// Outputs longer than this many lines start folded.
const FOLD = 12;

/** sortKey makes RFC 3339 times with any number of fraction digits sort as text. */
function sortKey(t: string | undefined) {
  return (t ?? "").replace(/(?:\.(\d+))?Z$/, (_, f = "") => `.${f.padEnd(9, "0")}Z`);
}

/** clock is the local time of day, as the logs list shows it. */
function clock(iso: string | undefined) {
  const d = new Date(iso ?? "");
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** groups splits sorted lines by a field, in the order each value first appears. */
export function groups(lines: LogEntry[], field: string | undefined): LogEntry[][] {
  if (!field) return [lines];
  const out = new Map<string, LogEntry[]>();
  for (const e of lines) {
    const k = e[field] ?? "";
    const g = out.get(k);
    if (g) g.push(e);
    else out.set(k, [e]);
  }
  return [...out.values()];
}

/**
 * pauses is how many ms passed between one command finishing and the next one
 * starting, by line. A line's time is when its command finished. Undefined for
 * the first command, other lines, and commands that ran at the same time.
 */
export function pauses(lines: LogEntry[], fields: TerminalFields): (number | undefined)[] {
  let last: number | undefined;
  return lines.map((e) => {
    if (!fields.duration || e[fields.command] === undefined) return undefined;
    const end = Date.parse(e._time ?? "");
    const gap = last === undefined ? undefined : end - Number(e[fields.duration] ?? 0) - last;
    if (!Number.isNaN(end)) last = end;
    return gap === undefined || Number.isNaN(gap) || gap < 0 ? undefined : gap;
  });
}

/** between is how long after one group's last line the next group starts, in words. */
function between(before: LogEntry[], after: LogEntry[]) {
  const ms = Date.parse(after[0]._time ?? "") - Date.parse(before[before.length - 1]._time ?? "");
  return Number.isNaN(ms) || ms < 0 ? "" : `${ms < 1000 ? "under 1s" : duration(Math.round(ms / 1000)).replace(".0s", "s")} after the one before`;
}

function day(iso: string | undefined) {
  const d = new Date(iso ?? "");
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function Output({ text }: { text: string }) {
  const lines = visible(text).split("\n");
  const long = lines.length > FOLD + 2;
  const [open, setOpen] = useState(!long);
  return (
    <>
      <pre className="m-0 whitespace-pre-wrap break-words font-mono text-fg/80">{(open ? lines : lines.slice(0, FOLD)).join("\n")}</pre>
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-muted underline-offset-2 hover:text-fg hover:underline">
          {open ? "show less" : `… ${lines.length - FOLD} more lines`}
        </button>
      )}
    </>
  );
}

/**
 * Log lines drawn as a terminal session, oldest first: each line with a
 * command field as prompt, command and output; any other line as a dimmed
 * "#" comment with its message, so events between commands stay in place.
 * Text is rendered as text, never as HTML. When limit lines came back, some
 * may be missing, and a first line says so.
 */
export function TerminalView({
  entries,
  fields,
  label = "Terminal",
  limit,
  maxHeight = "min(40rem, 75vh)",
}: {
  entries: LogEntry[];
  fields: TerminalFields;
  label?: string;
  limit?: number;
  maxHeight?: string;
}) {
  const lines = [...entries].sort((a, b) => sortKey(a._time).localeCompare(sortKey(b._time)));
  return (
    <div
      className="overflow-auto rounded-lg border border-line bg-panel-2 p-3 font-mono text-xs leading-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      style={{ maxHeight }}
      data-grow
      role="log"
      aria-label={label}
      tabIndex={0}
    >
      {limit !== undefined && entries.length >= limit && (
        <div className="mb-1 text-warn-ink"># only {limit} lines are shown; narrow the time range or the query to see the rest</div>
      )}
      {groups(lines, fields.group).map((g, n, all) => (
        <div key={n} className={fields.group && n > 0 ? "mt-4 border-t border-line pt-3" : undefined}>
          {fields.group && (
            <p className="mb-1.5 flex flex-wrap gap-x-3 font-sans text-xs">
              <span className="font-semibold text-fg first-letter:uppercase">
                {fields.group} {n + 1} of {all.length}
              </span>
              <span className="text-muted">{day(g[0]._time)}</span>
              {fields.duration && n > 0 && <span className="text-muted">{between(all[n - 1], g)}</span>}
            </p>
          )}
          <Lines lines={g} fields={fields} />
        </div>
      ))}
    </div>
  );
}

function Lines({ lines, fields }: { lines: LogEntry[]; fields: TerminalFields }) {
  const gaps = pauses(lines, fields);
  return (
    <>
      {lines.map((e, i) => {
        const time = (
          <time dateTime={e._time} className="ml-auto shrink-0 text-[11px] text-muted tabular-nums">
            {clock(e._time)}
          </time>
        );
        const command = e[fields.command];
        if (command === undefined) {
          return (
            <div key={i} className={`flex gap-3 ${/^(warn|error|fatal)/i.test(e.severity_text ?? "") ? "font-semibold text-warn-ink" : "text-muted"}`}>
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words"># {visible(e._msg ?? "")}</span>
              {time}
            </div>
          );
        }
        const note = fields.note ? e[fields.note] : undefined;
        const output = e[fields.output];
        return (
          <div key={i} className="mt-1.5 first:mt-0">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="min-w-0 flex-[1_1_16rem] whitespace-pre-wrap break-words">
                <span className="text-good-ink">{visible(e[fields.prompt] ?? "$")}</span> <span className="font-semibold text-fg">{visible(command)}</span>
              </span>
              <span className="ml-auto flex min-w-0 max-w-full items-baseline gap-2 text-[11px]">
                {note && <span className="min-w-0 break-words text-accent">{visible(note)}</span>}
                {gaps[i] !== undefined && (
                  <span className="shrink-0 text-muted tabular-nums" title="Time since the command before it finished">
                    {pause(gaps[i])}
                  </span>
                )}
                {time}
              </span>
            </div>
            {output && <Output text={output} />}
          </div>
        );
      })}
    </>
  );
}
