import { useQuery } from "@tanstack/react-query";
import { api, type Check, type Dashboard } from "../lib/api";
import { rangeSeconds } from "../lib/time";
import { useChecks } from "./StatusPanel";
import { worst, type Level } from "./Status";

/** statusChecks are every check in a dashboard's status panels, top level and in sections. */
export function statusChecks(d: Dashboard | undefined): Check[] {
  if (!d) return [];
  const panels = [...d.panels, ...(d.sections ?? []).flatMap((s) => s.panels)];
  return panels.filter((p) => p.type === "status").flatMap((p) => p.checks ?? []);
}

export interface DashboardVerdict {
  level: Level;
  /** One line: "All well", or what's wrong. */
  text: string;
  /** Whether the dashboard has any checks at all. */
  checked: boolean;
  loading: boolean;
}

/** useDashboardStatus runs a dashboard's status checks over its own default range, for Home and
 * the dashboards list. */
export function useDashboardStatus(id: string): DashboardVerdict {
  const dash = useQuery({ queryKey: ["dashboard", id], queryFn: ({ signal }) => api.dashboard(id, signal), staleTime: 60_000 });
  const checks = statusChecks(dash.data);
  const { problems, failed, fine, loading } = useChecks(checks, {}, rangeSeconds(dash.data?.range ?? "1h"));
  if (dash.isPending || (checks.length > 0 && loading)) return { level: "unknown", text: "Checking…", checked: true, loading: true };
  if (dash.error) return { level: "unknown", text: "Couldn't load", checked: true, loading: false };
  if (!checks.length) return { level: "good", text: "", checked: false, loading: false };
  const levels: Level[] = [
    ...problems.map((p) => (p.check.level === "warn" ? "warn" : "bad") as Level),
    ...failed.map(() => "unknown" as Level),
  ];
  const level = worst(levels.length ? levels : ["good"]);
  const text = problems.length
    ? problems.map((p) => p.check.title).join(" · ")
    : failed.length
      ? `Couldn't check ${failed.map((f) => `“${f.check.title}”`).join(", ")}`
      : fine.length === checks.length
        ? "All well"
        : "Checking…";
  return { level, text, checked: true, loading: false };
}
