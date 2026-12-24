import { Link } from "react-router";
import { useDashboardStatus } from "../components/DashboardStatus";
import { StatusIcon } from "../components/Status";
import { card, EmptyState, PageHeader, skeleton } from "../components/ui";
import type { DashboardSummary } from "../lib/api";
import { useDashboards, useKeep } from "../lib/hooks";

/** DashboardsPage lists every dashboard by group, each with what it's for and its checks in one line. */
export function DashboardsPage() {
  const dashboards = useDashboards();
  // The built-in host and overview dashboards live on the Hosts pages.
  const list = (dashboards.data ?? []).filter((d) => d.id !== "overview" && d.id !== "host");
  const groups = new Map<string, DashboardSummary[]>();
  for (const d of list) groups.set(d.group ?? "Dashboards", [...(groups.get(d.group ?? "Dashboards") ?? []), d]);
  return (
    <div className="space-y-6">
      <PageHeader title="Dashboards" sub={list.length ? `${list.length} dashboard${list.length === 1 ? "" : "s"}` : undefined} />
      {dashboards.isPending && <div className={`${skeleton} h-24`} />}
      {!dashboards.isPending && !list.length && <EmptyState>No dashboards yet. They're defined in tremolo's configuration.</EmptyState>}
      {[...groups].map(([g, ds]) => (
        <section key={g} className="space-y-2" aria-label={g}>
          <h2 className="text-sm font-medium text-muted">{g}</h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {ds.map((d) => (
              <DashboardCard key={d.id} d={d} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function DashboardCard({ d }: { d: DashboardSummary }) {
  const keep = useKeep();
  const v = useDashboardStatus(d.id);
  return (
    <Link to={keep(`/d/${encodeURIComponent(d.id)}`)} className={`${card} block min-w-0 p-4 transition-colors hover:border-accent`}>
      <p className="font-medium">{d.title}</p>
      {d.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{d.description}</p>}
      {v.checked && (
        <p className={`mt-2 flex items-center gap-1.5 text-sm ${v.level === "good" ? "text-muted" : ""}`}>
          <StatusIcon level={v.level} label="" />
          <span className="min-w-0 truncate">{v.text}</span>
        </p>
      )}
    </Link>
  );
}
