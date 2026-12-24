import type { Panel as PanelSpec } from "../lib/api";
import { Panel } from "./Panel";

export function PanelGrid({ dashboard, panels, vars, rangeSeconds }: { dashboard?: string; panels: PanelSpec[]; vars: Record<string, string>; rangeSeconds: number }) {
  return (
    <div className="panel-grid grid grid-cols-1 gap-4 md:grid-cols-6 lg:grid-cols-12">
      {panels.map((p, i) => (
        <Panel key={`${i}-${p.title}`} dashboard={dashboard} panel={p} vars={vars} rangeSeconds={rangeSeconds} />
      ))}
    </div>
  );
}
