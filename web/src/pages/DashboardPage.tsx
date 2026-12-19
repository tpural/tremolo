import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { PanelGrid } from "../components/PanelGrid";
import { api } from "../lib/api";
import { useRange } from "../lib/hooks";
import { ErrorNote, PageHeader, skeleton } from "../components/ui";

export function DashboardPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const range = useRange();
  const dash = useQuery({ queryKey: ["dashboard", id], queryFn: ({ signal }) => api.dashboard(id, signal) });
  if (dash.error) return <ErrorNote error={dash.error} />;
  if (!dash.data) {
    return (
      <div className="space-y-6" aria-label="Loading dashboard">
        <div className={`${skeleton} h-9 w-1/3`} />
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`${skeleton} h-56`} />
          ))}
        </div>
      </div>
    );
  }
  const vars = Object.fromEntries((dash.data.variables ?? []).map((v) => [v, params.get(v) ?? ""]));
  return (
    <div className="space-y-6">
      <PageHeader title={dash.data.title} sub={dash.data.description} />
      {Object.keys(vars).length > 0 && (
        <Variables
          key={params.toString()}
          vars={vars}
          set={(name, value) =>
            setParams((p) => {
              const next = new URLSearchParams(p);
              if (value) next.set(name, value);
              else next.delete(name);
              return next;
            })
          }
        />
      )}
      <PanelGrid dashboard={dash.data.id} panels={dash.data.panels} vars={vars} rangeSeconds={range.seconds} />
    </div>
  );
}

/** A box per dashboard variable; the value lives in the page address. */
function Variables({ vars, set }: { vars: Record<string, string>; set: (name: string, value: string) => void }) {
  return (
    <div className="flex flex-wrap gap-3">
      {Object.entries(vars).map(([name, value]) => (
        <Variable key={name} name={name} value={value} set={(v) => set(name, v)} />
      ))}
    </div>
  );
}

function Variable({ name, value, set }: { name: string; value: string; set: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="flex items-center gap-2 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        set(draft.trim());
      }}
    >
      <label htmlFor={`var-${name}`} className="text-muted">
        {name}
      </label>
      <input
        id={`var-${name}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="any"
        className="w-64 rounded-md border border-line bg-panel px-2 py-1 font-mono text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      />
      <button type="submit" className="rounded-md border border-line px-2 py-1 text-muted hover:text-fg">
        Show
      </button>
      {value && (
        <button type="button" onClick={() => set("")} className="rounded-md px-2 py-1 text-muted hover:text-fg">
          Clear
        </button>
      )}
    </form>
  );
}
