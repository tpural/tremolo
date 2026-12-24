import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useDashboardStatus, type DashboardVerdict } from "../components/DashboardStatus";
import { StatusIcon, worst, type Level } from "../components/Status";
import { card, skeleton, useDocumentTitle } from "../components/ui";
import type { Alert, Host } from "../lib/api";
import { useAlerts, useDashboards, useHosts, useMe, useOpenInvestigations, useRunbookProposals, useVersion } from "../lib/hooks";
import { sleeping } from "../components/HostTiles";
import { needsAttention } from "./Overview";

/** needsAction is a firing alert nobody has in hand yet: not acknowledged, silenced or held. */
export function needsAction(a: Alert): boolean {
  return a.state === "firing" && !a.acked && !a.silenced && !a.maintenance;
}

function alertLevel(a: Alert): Level {
  return a.severity === "page" ? "bad" : a.severity === "warn" ? "warn" : "info";
}

/** verdict rolls everything Home knows into one level and one sentence. */
export function verdict(input: { alerts: Alert[]; hosts: Host[]; dashboards: { title: string; v: DashboardVerdict }[]; loading: boolean }) {
  const loud = input.alerts.filter((a) => needsAction(a) && a.severity !== "info");
  const down = input.hosts.filter(needsAttention);
  const dash = input.dashboards.filter((d) => d.v.checked && !d.v.loading && d.v.level !== "good");
  const levels: Level[] = [...loud.map(alertLevel), ...down.map(() => "bad" as Level), ...dash.map((d) => d.v.level)];
  const parts = [
    loud.length && `${loud.length} alert${loud.length === 1 ? "" : "s"} need${loud.length === 1 ? "s" : ""} action`,
    down.length && `${down.length} host${down.length === 1 ? "" : "s"} down`,
    ...dash.map((d) => `${d.title}: ${d.v.text}`),
  ].filter(Boolean) as string[];
  if (!levels.length) return { level: (input.loading ? "unknown" : "good") as Level, title: input.loading ? "Checking everything…" : "All quiet", parts };
  return { level: worst(levels), title: `${parts.length} thing${parts.length === 1 ? "" : "s"} need${parts.length === 1 ? "s" : ""} a look`, parts };
}

/** HomePage answers "is everything OK?" across alerts, hosts, agents and every dashboard's checks,
 * and links to where each answer comes from. */
export function HomePage() {
  useDocumentTitle("Home");
  const me = useMe();
  const version = useVersion();
  const seesAlerts = Boolean(version.data?.alerts) && me.data?.role !== "viewer";
  const alerts = useAlerts(seesAlerts);
  const hosts = useHosts();
  const dashboards = useDashboards();
  const investigations = useOpenInvestigations();
  const proposals = useRunbookProposals(seesAlerts);
  // Each dashboard row runs its own checks and reports here, so the banner can roll them up.
  const [verdicts, setVerdicts] = useState<Record<string, DashboardVerdict>>({});
  const report = useCallback((id: string, v: DashboardVerdict) => {
    setVerdicts((old) => (old[id]?.level === v.level && old[id]?.text === v.text && old[id]?.loading === v.loading ? old : { ...old, [id]: v }));
  }, []);

  const list = (dashboards.data ?? []).filter((d) => d.id !== "overview" && d.id !== "host");
  const all = alerts.data?.alerts ?? [];
  const v = verdict({
    alerts: all,
    hosts: hosts.data ?? [],
    dashboards: list.map((d) => ({ title: d.title, v: verdicts[d.id] ?? { level: "unknown", text: "", checked: true, loading: true } })),
    loading: hosts.isPending || (seesAlerts && alerts.isPending) || list.some((d) => verdicts[d.id]?.loading !== false),
  });

  return (
    <div className="space-y-6">
      <Banner level={v.level} title={v.title} parts={v.parts} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {seesAlerts && <AlertsCard alerts={all} loading={alerts.isPending} error={alerts.error} />}
        <HostsCard hosts={hosts.data} loading={hosts.isPending} />
        {version.data?.agents && seesAlerts && (
          <Card title="Agents" to="/investigations" more="Investigations">
            {investigations.isPending ? (
              <div className={`${skeleton} h-12`} />
            ) : (
              <>
                <p className="text-sm">
                  {investigations.data?.length ? `${investigations.data.length} open investigation${investigations.data.length === 1 ? "" : "s"}` : "No open investigations"}
                </p>
                <ul className="mt-1 space-y-1 text-sm">
                  {(investigations.data ?? []).slice(0, 3).map((i) => (
                    <li key={i.id} className="truncate">
                      <Link to={`/investigations/${i.id}`} className="hover:text-accent hover:underline">
                        {i.title}
                      </Link>
                    </li>
                  ))}
                </ul>
                {(proposals.data?.length ?? 0) > 0 && (
                  <p className="mt-2 text-sm">
                    <Link to="/runbooks" className="text-accent hover:underline">
                      {proposals.data!.length} runbook edit{proposals.data!.length === 1 ? "" : "s"} waiting for you
                    </Link>
                  </p>
                )}
              </>
            )}
          </Card>
        )}
      </div>
      {list.length > 0 && (
        <section className={`${card} p-4`} aria-label="Dashboards">
          <div className="mb-2 flex items-baseline gap-2">
            <h2 className="text-base font-semibold">Dashboards</h2>
            <Link to="/d" className="ml-auto inline-flex items-center gap-1 text-sm text-accent hover:underline">
              All dashboards <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <ul className="divide-y divide-line">
            {list.map((d) => (
              <DashboardRow key={d.id} id={d.id} title={d.title} group={d.group} report={report} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function DashboardRow({ id, title, group, report }: { id: string; title: string; group?: string; report: (id: string, v: DashboardVerdict) => void }) {
  const v = useDashboardStatus(id);
  // Tell Home once per change; the banner is built from these.
  useReport(id, v, report);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <Link to={`/d/${encodeURIComponent(id)}`} className="font-medium hover:text-accent hover:underline">
        {title}
      </Link>
      {group && <span className="text-xs text-muted">{group}</span>}
      {v.checked && (
        <span className={`ml-auto flex min-w-0 items-center gap-1.5 text-sm ${v.level === "good" ? "text-muted" : ""}`}>
          <StatusIcon level={v.level} label="" />
          <span className="min-w-0 truncate">{v.text}</span>
        </span>
      )}
    </li>
  );
}

/** useReport tells Home a dashboard's verdict whenever its content changes. */
function useReport(id: string, v: DashboardVerdict, report: (id: string, v: DashboardVerdict) => void) {
  const { level, text, checked, loading } = v;
  useEffect(() => report(id, { level, text, checked, loading }), [id, level, text, checked, loading, report]);
}

function Banner({ level, title, parts }: { level: Level; title: string; parts: string[] }) {
  const calm = level === "good" || level === "unknown";
  const tone = level === "bad" ? "border-bad/40 bg-bad/5" : level === "warn" ? "border-warn/40 bg-warn/5" : "border-line bg-panel";
  return (
    <section className={`flex items-center gap-4 rounded-card border p-4 ${tone}`} aria-live="polite">
      <div className="flex size-12 shrink-0 items-center justify-center rounded-card bg-panel-2 ring-1 ring-line sm:size-14">
        <img src={calm ? "/loon-quiet.png" : "/loon-calling.png"} alt="" className="w-10 sm:w-12" />
      </div>
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          {!calm && <StatusIcon level={level} className="size-5" label="" />}
          {title}
        </h1>
        <p className="text-sm text-muted">{parts.length ? parts.join(" · ") : "Alerts, hosts and every dashboard's checks are fine."}</p>
      </div>
    </section>
  );
}

function Card({ title, to, more, children }: { title: string; to: string; more: string; children: ReactNode }) {
  return (
    <section className={`${card} flex flex-col p-4`} aria-label={title}>
      <h2 className="mb-2 text-base font-semibold">{title}</h2>
      <div className="flex-1">{children}</div>
      <Link to={to} className="mt-3 inline-flex items-center gap-1 text-sm text-accent hover:underline">
        {more} <ArrowRight className="size-3.5" />
      </Link>
    </section>
  );
}

function AlertsCard({ alerts, loading, error }: { alerts: Alert[]; loading: boolean; error: unknown }) {
  const needs = alerts.filter(needsAction).sort((a, b) => rank(a) - rank(b));
  const handled = alerts.filter((a) => a.state === "firing" && !needsAction(a)).length;
  const pending = alerts.filter((a) => a.state === "pending").length;
  return (
    <Card title="Alerts" to="/alerts" more="Alerts">
      {loading ? (
        <div className={`${skeleton} h-12`} />
      ) : error ? (
        <p className="flex items-center gap-1.5 text-sm">
          <StatusIcon level="unknown" label="" /> Couldn't load alerts
        </p>
      ) : needs.length ? (
        <ul className="space-y-1.5 text-sm">
          {needs.slice(0, 5).map((a) => (
            <li key={a.id} className="flex items-start gap-1.5">
              <StatusIcon level={alertLevel(a)} className="mt-0.5 size-4" />
              <Link to={`/alerts#alert-${encodeURIComponent(a.id)}`} className="min-w-0 hover:text-accent hover:underline">
                {a.summary}
              </Link>
            </li>
          ))}
          {needs.length > 5 && <li className="text-muted">and {needs.length - 5} more</li>}
        </ul>
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <StatusIcon level="good" label="" /> Nothing needs action
        </p>
      )}
      {!loading && !error && (handled > 0 || pending > 0) && (
        <p className="mt-2 text-xs text-muted">{[handled && `${handled} handled`, pending && `${pending} pending`].filter(Boolean).join(" · ")}</p>
      )}
    </Card>
  );
}

function rank(a: Alert) {
  return a.severity === "page" ? 0 : a.severity === "warn" ? 1 : 2;
}

function HostsCard({ hosts, loading }: { hosts?: Host[]; loading: boolean }) {
  const list = hosts ?? [];
  const down = list.filter(needsAttention);
  const asleep = list.filter((h) => sleeping(h.state)).length;
  const maintenance = list.filter((h) => h.state === "maintenance").length;
  return (
    <Card title="Hosts" to="/hosts" more="Hosts">
      {loading ? (
        <div className={`${skeleton} h-12`} />
      ) : down.length ? (
        <ul className="space-y-1.5 text-sm">
          {down.map((h) => (
            <li key={h.name} className="flex items-center gap-1.5">
              <StatusIcon level="bad" className="size-4" />
              <Link to={`/hosts/${encodeURIComponent(h.name)}`} className="hover:text-accent hover:underline">
                {h.name}
              </Link>
              <span className="text-muted">{h.state === "notready" ? "not ready" : h.state}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <StatusIcon level="good" label="" />
          {list.length ? `${list.length} host${list.length === 1 ? "" : "s"}, all up` : "No hosts yet"}
        </p>
      )}
      {!loading && (asleep > 0 || maintenance > 0) && (
        <p className="mt-2 text-xs text-muted">{[asleep && `${asleep} asleep`, maintenance && `${maintenance} in maintenance`].filter(Boolean).join(" · ")}</p>
      )}
    </Card>
  );
}
