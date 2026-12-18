import type { LogEntry, TerminalFields } from "../lib/api";

/**
 * Log lines drawn as a terminal session, oldest first: each line with a
 * command field as prompt, command and output; any other line as a dimmed
 * "#" comment with its message, so events between commands stay in place.
 * Text is rendered as text, never as HTML.
 */
export function TerminalView({ entries, fields, maxHeight = "40rem" }: { entries: LogEntry[]; fields: TerminalFields; maxHeight?: string }) {
  const lines = [...entries].sort((a, b) => (a._time ?? "").localeCompare(b._time ?? ""));
  return (
    <div
      className="overflow-auto rounded-lg border border-line bg-panel-2 p-3 font-mono text-xs leading-5"
      style={{ maxHeight }}
      role="log"
      aria-label="Terminal"
    >
      {lines.map((e, i) => {
        const time = (e._time ?? "").slice(11, 19);
        const command = e[fields.command];
        const note = fields.note ? e[fields.note] : undefined;
        if (command === undefined) {
          return (
            <div key={i} className="whitespace-pre-wrap break-words text-muted" title={e._time}>
              # {e._msg}
            </div>
          );
        }
        const output = e[fields.output];
        return (
          <div key={i} className="mt-1 first:mt-0" title={e._time}>
            <div className="flex gap-3">
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                <span className="text-good">{e[fields.prompt] ?? "$"}</span> <span className="text-fg">{command}</span>
              </span>
              <span className="shrink-0 text-[11px] text-muted">
                {note && <span className="text-accent">{note}</span>} {time}
              </span>
            </div>
            {output && <pre className="m-0 whitespace-pre-wrap break-words text-fg/80">{output}</pre>}
          </div>
        );
      })}
    </div>
  );
}
