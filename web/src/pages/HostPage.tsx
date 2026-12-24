import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Wrench } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { KindBadge, sleepNote, sleeping, STATE, untilNote } from "../components/HostTiles";
import { PanelGrid } from "../components/PanelGrid";
import { PodTable } from "../components/PodTable";
import { api, can, type Host, type Power } from "../lib/api";
import { ago, duration, formatValue } from "../lib/format";
import { useHosts, useMe, useRange } from "../lib/hooks";
import { button, message, PageHeader, SectionHeader, skeleton } from "../components/ui";

export function HostPage() {
  const { name = "" } = useParams();
  const hosts = useHosts();
  const range = useRange();
  const role = useMe().data?.role;
  const dash = useQuery({ queryKey: ["dashboard", "host"], queryFn: ({ signal }) => api.dashboard("host", signal) });
  const node = hosts.data?.find((n) => n.name === name);
  const s = node ? STATE[node.state] : undefined;

  return (
    <div className="space-y-6">
      <div>
        <PageHeader
          back={{ to: "/hosts", label: "Hosts" }}
          docTitle={name}
          title={
            <span className="flex items-center gap-3">
              {name}
              {s && <span className={`rounded-full border border-line px-2 py-0.5 text-xs font-medium ${s.text}`}>{s.label}</span>}
              {node && (
                <span className="text-base font-normal">
                  <KindBadge host={node} />
                </span>
              )}
            </span>
          }
        />
        {node && (
          <p className="text-sm text-muted">
            {[
              node.kind === "kubernetes" ? `Kubernetes node${node.cluster ? ` in ${node.cluster}` : ""}` : "Server",
              node.source && `via ${node.source}`,
              node.roles?.join(", "),
              ...Object.entries(node.details ?? {}).map(([k, v]) => `${node.stateBy ?? ""} ${k} ${v}`.trim()),
              node.arch,
              node.cpu && `${node.cpu} cores`,
              node.memoryBytes && formatValue(node.memoryBytes, "bytes"),
              node.address,
              node.kubelet,
              node.lastSeen && `metrics ${ago(node.lastSeen)} ago`,
              node.since && `${s?.label.toLowerCase()} for ${ago(node.since)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {node && sleeping(node.state) && (
          <p className="mt-3 rounded-lg border border-line-strong/70 bg-panel px-3 py-2 text-sm">
            {sleepNote(node.state)}
            {node.stateBy && node.stateBy !== "kubernetes" ? ` by ${node.stateBy}` : ""}
            {node.details?.group ? ` (group ${node.details.group})` : ""}. It wakes when it's needed; charts show a gap while it sleeps.
          </p>
        )}
        {node && <Maintenance host={node} editor={can(role, "editor")} />}
      </div>
      {node?.kind === "kubernetes" && node.state !== "off" && <PodTable host={name} />}
      <PowerHistory host={name} />
      <StateHistory host={name} />
      {dash.data && <PanelGrid dashboard={dash.data.id} panels={dash.data.panels} vars={{ host: name }} rangeSeconds={range.seconds} />}
    </div>
  );
}

const POWER_DAYS = 7;

/** PowerHistory is a week of a host's states as a strip, with how its wakes went. Shown once it has slept or been off. */
function PowerHistory({ host }: { host: string }) {
  const power = useQuery({ queryKey: ["power", host], queryFn: ({ signal }) => api.power(host, POWER_DAYS, signal), staleTime: 60_000 });
  const p = power.data;
  if (!p?.segments.some((s) => s.state === "asleep" || s.state === "off")) return null;
  return (
    <section className="space-y-2">
      <SectionHeader title={`Power, last ${POWER_DAYS} days`} />
      <div className="rounded-xl border border-line bg-panel p-3">
        <Strip power={p} />
        <p className="mt-3 text-sm text-muted">{powerSummary(p)}</p>
      </div>
    </section>
  );
}

function Strip({ power: p }: { power: Power }) {
  const start = Date.parse(p.from);
  const span = Date.parse(p.to) - start;
  const days = Array.from({ length: POWER_DAYS + 1 }, (_, i) => start + (i * span) / POWER_DAYS);
  return (
    <div>
      <div className="flex h-6 overflow-hidden rounded-md bg-panel-2" role="img" aria-label={`States over the last ${POWER_DAYS} days`}>
        {p.segments.map((s, i) => {
          const st = s.state ? STATE[s.state] : undefined;
          const width = ((Date.parse(s.to) - Date.parse(s.from)) / span) * 100;
          return (
            <span
              key={i}
              className={`h-full ${st?.dot ?? "bg-line"}`}
              style={{ width: `${width}%` }}
              title={`${st?.label ?? "Not recorded"}: ${new Date(s.from).toLocaleString()} – ${new Date(s.to).toLocaleString()}${s.reason ? ` (${s.reason})` : ""}`}
            />
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted">
        {days.map((d, i) => (
          <span key={i}>{i === POWER_DAYS ? "now" : new Date(d).toLocaleDateString(undefined, { weekday: "short" })}</span>
        ))}
      </div>
    </div>
  );
}

function powerSummary(p: Power) {
  const asleep = p.segments.filter((s) => s.state === "asleep" || s.state === "off").reduce((t, s) => t + Date.parse(s.to) - Date.parse(s.from), 0);
  const share = Math.round((asleep / (Date.parse(p.to) - Date.parse(p.from))) * 100);
  return [
    `Asleep or off ${share}% of the time`,
    p.wakes
      ? `woke ${p.wakes} time${p.wakes === 1 ? "" : "s"}, usually in ${duration(p.wakeMedian / 1e9)} (slowest ${duration(p.wakeMax / 1e9)})`
      : "didn't wake",
    p.slept && `last slept ${ago(p.slept)} ago`,
    p.woke && `last woke ${ago(p.woke)} ago`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** stateQuery is the LogsQL for one host's state changes. */
export function stateQuery(host: string) {
  return `stream:="tremolo-hosts" host:=${JSON.stringify(host)}`;
}

/** StateHistory lists a host's state changes over the last month, newest first. */
function StateHistory({ host }: { host: string }) {
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const [open, setOpen] = useState(false);
  const changes = useQuery({
    queryKey: ["host-states", host, now],
    queryFn: ({ signal }) => api.logs(stateQuery(host), now - 30 * 86400, now + 60, 200, signal),
  });
  const rows = changes.data ?? [];
  const shown = open ? rows : rows.slice(0, 5);
  return (
    <section className="space-y-2">
      <SectionHeader title="State changes, last 30 days" />
      <ul className="divide-y divide-line/60 rounded-xl border border-line bg-panel">
        {shown.map((e, i) => {
          const st = STATE[e.state as Host["state"]];
          return (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-1.5 text-sm">
              <span className="w-40 shrink-0 font-mono text-xs text-muted">{new Date(e._time).toLocaleString()}</span>
              <span>
                {e.from && <span className="text-muted">{STATE[e.from as Host["state"]]?.label.toLowerCase() ?? e.from} → </span>}
                <span className={`font-medium ${st?.text ?? ""}`}>{st?.label.toLowerCase() ?? e.state}</span>
              </span>
              {e.state_by && <span className="text-xs text-muted">by {e.state_by}</span>}
              {e.reason && <span className="text-xs text-muted">{e.reason}</span>}
            </li>
          );
        })}
        {!rows.length && (
          <li className="px-3 py-3 text-sm text-muted">
            {changes.isLoading ? (
              <span className={`${skeleton} block h-5`} />
            ) : (
              "No changes recorded in the last 30 days. tremolo records each host's state as it changes."
            )}
          </li>
        )}
      </ul>
      {rows.length > 5 && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-sm text-accent">
          {open ? "Fewer" : `All ${rows.length}`}
        </button>
      )}
    </section>
  );
}

const DURATIONS: { label: string; hours?: number }[] = [
  { label: "1 hour", hours: 1 },
  { label: "4 hours", hours: 4 },
  { label: "1 day", hours: 24 },
  { label: "1 week", hours: 168 },
  { label: "Until I end it" },
];

/** Maintenance shows a host's maintenance window and lets a person start or end one. */
function Maintenance({ host, editor }: { host: Host; editor: boolean }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState<number | undefined>(1);
  const [note, setNote] = useState("");
  const done = () => {
    setOpen(false);
    void client.invalidateQueries({ queryKey: ["hosts"] });
  };
  const start = useMutation({
    mutationFn: () => api.setMaintenance(host.name, hours ? new Date(Date.now() + hours * 3600_000).toISOString() : undefined, note.trim()),
    onSuccess: done,
  });
  const end = useMutation({ mutationFn: () => api.clearMaintenance(host.name), onSuccess: done });
  const error = start.error ?? end.error;

  if (host.state === "maintenance") {
    const manual = host.stateBy === "maintenance";
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-line-strong/70 bg-panel px-3 py-2 text-sm">
        <Wrench className="size-4 text-sleep" />
        <span>
          In maintenance {manual ? untilNote(host.until) : `(${host.reason || host.stateBy})`}
          {manual && host.reason ? `: ${host.reason}` : ""}.
        </span>
        {manual && editor && (
          <button
            type="button"
            className="ml-auto rounded-md border border-line px-2 py-0.5 text-xs hover:border-accent"
            onClick={() => end.mutate()}
          >
            {end.isPending ? "Ending…" : "End maintenance"}
          </button>
        )}
        {error && <span className="w-full text-xs text-bad">{message(error)}</span>}
      </div>
    );
  }
  if (!editor) return null;
  if (!open) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className={button("secondary", "sm")} onClick={() => setOpen(true)}>
          <Wrench className="size-3.5" /> Start maintenance…
        </button>
        <Link to="/maintenance" className="text-xs text-muted hover:text-fg">
          Plan maintenance on the calendar
        </Link>
      </div>
    );
  }
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line-strong/70 bg-panel px-3 py-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        start.mutate();
      }}
    >
      <Wrench className="size-4 text-muted" />
      <select
        value={hours ?? ""}
        onChange={(e) => setHours(e.target.value ? Number(e.target.value) : undefined)}
        className="rounded-md border border-line-strong/70 bg-panel px-2 py-1 text-xs"
        aria-label="How long"
      >
        {DURATIONS.map((d) => (
          <option key={d.label} value={d.hours ?? ""}>
            {d.label}
          </option>
        ))}
      </select>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        placeholder="What's happening (optional)"
        className="min-w-48 flex-1 rounded-md border border-line-strong/70 bg-panel px-2 py-1 text-xs"
      />
      <button
        type="submit"
        disabled={start.isPending}
        className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-on-accent disabled:opacity-60"
      >
        {start.isPending ? "Starting…" : "Start"}
      </button>
      <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error && <span className="w-full text-xs text-bad">{message(error)}</span>}
    </form>
  );
}
