import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigationType, useParams, useSearchParams } from "react-router";
import { PanelGrid } from "../components/PanelGrid";
import { api, type ChoiceVariable, type Section as SectionSpec } from "../lib/api";
import { anchor } from "../lib/format";
import { Picked, useRange } from "../lib/hooks";
import { choiceVariables, fillChoices, pick, usesVariable } from "../lib/variables";
import { button, ErrorNote, field, fieldSm, PageHeader, skeleton } from "../components/ui";

export function DashboardPage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const dash = useQuery({ queryKey: ["dashboard", id], queryFn: ({ signal }) => api.dashboard(id, signal) });
  const range = useRange(dash.data?.range);
  const detail = dash.data?.detail;
  const subject = (detail && params.get(detail.variable)) ?? "";
  useScroll(subject, Boolean(dash.data));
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
  const vars = Object.fromEntries((dash.data.variables ?? []).filter((v) => typeof v === "string").map((v) => [v, params.get(v) ?? ""]));
  const boxes = Object.fromEntries(Object.entries(vars).filter(([v]) => v !== detail?.variable));
  const set = (name: string, value: string) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    });
  const page = detail && subject ? detail : dash.data;
  const choices = choiceVariables(dash.data.variables);
  const chosen = Object.fromEntries(choices.map((v) => [v.name, pick(v, params.get(v.name)).name]));
  const picked = Object.fromEntries(choices.filter((v) => chosen[v.name] !== v.choices[0].name).map((v) => [v.name, chosen[v.name]]));
  const view = fillChoices(page, choices, chosen);
  const lists = choices.filter((v) => usesVariable(page, v.name));
  const asked = { ...vars, ...chosen }; // what a summary's server needs to fill in its query
  const choose = (v: ChoiceVariable, name: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (name === v.choices[0].name) next.delete(v.name);
        else next.set(v.name, name);
        return next;
      },
      { replace: true },
    );
  const others = new URLSearchParams(params);
  if (detail) others.delete(detail.variable);
  others.delete("range"); // PageHeader adds it
  return (
    <Picked value={picked}>
      <div className="space-y-6">
        {detail && subject ? (
          <PageHeader
            title={<span className="break-all">{subject}</span>}
            docTitle={`${subject} · ${dash.data.title}`}
            mono
            sub={detail.help}
            back={{ to: others.size ? `?${others}` : `/d/${id}`, label: detail.back ?? dash.data.title }}
          />
        ) : (
          <PageHeader
            title={dash.data.title}
            sub={dash.data.description}
            actions={detail && <Open label={detail.label ?? detail.variable} open={(v) => set(detail.variable, v)} />}
          />
        )}
        {Object.keys(boxes).length > 0 && <Variables key={params.toString()} vars={boxes} set={set} />}
        {lists.length > 0 && <Choices variables={lists} chosen={chosen} choose={choose} />}
        {(view.sections?.length ?? 0) >= 2 && <Contents sections={view.sections!} />}
        {view.panels.length > 0 && <PanelGrid key={subject} dashboard={dash.data.id} panels={view.panels} vars={asked} rangeSeconds={range.seconds} />}
        {view.sections?.map((s) => <Section key={`${subject}-${s.title}`} dashboard={dash.data.id} section={s} vars={asked} rangeSeconds={range.seconds} />)}
      </div>
    </Picked>
  );
}

// Where each visited page was scrolled to, by its place in the browser's history.
const positions = new Map<string, number>();

/**
 * useScroll makes a detail view feel like a page of its own: opening it starts
 * at the top, with the title focused, and Back returns to where the list was.
 */
function useScroll(subject: string, ready: boolean) {
  const { key } = useLocation();
  const how = useNavigationType();
  const last = useRef(subject);
  useLayoutEffect(() => {
    if (!ready) return;
    const save = () => positions.set(key, window.scrollY);
    let restoring = 0;
    if (last.current !== subject) {
      last.current = subject;
      const top = how === "POP" ? (positions.get(key) ?? 0) : 0;
      window.scrollTo(0, top);
      // Panels that load again make the page shorter at first, so try again as it grows.
      const until = Date.now() + 1500;
      const again = () => {
        if (Math.abs(window.scrollY - top) < 2 || Date.now() > until) {
          window.addEventListener("scroll", save, { passive: true });
          return;
        }
        window.scrollTo(0, top);
        restoring = requestAnimationFrame(again);
      };
      restoring = requestAnimationFrame(again);
      const title = document.querySelector<HTMLElement>("main h1");
      if (title) {
        title.tabIndex = -1;
        title.style.outline = "none";
        title.focus({ preventScroll: true });
      }
    } else {
      window.addEventListener("scroll", save, { passive: true });
    }
    return () => {
      cancelAnimationFrame(restoring);
      window.removeEventListener("scroll", save);
    };
  }, [key, subject, how, ready]);
}

/** Section is a titled group of panels. A collapsed one loads when it's opened, by hand or by a link to its id. */
function Section({ dashboard, section, vars, rangeSeconds }: { dashboard: string; section: SectionSpec; vars: Record<string, string>; rangeSeconds: number }) {
  const { hash, key } = useLocation();
  const id = anchor(section);
  const target = hash === `#${id}`;
  const [open, setOpen] = useState(!section.collapsed || target);
  const el = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!target) return;
    setOpen(true);
    // After it opens, so there's something to scroll to.
    const t = setTimeout(() => el.current?.scrollIntoView({ block: "start" }), 50);
    return () => clearTimeout(t);
  }, [target, key]);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section ref={el} id={id} className="scroll-mt-28 space-y-3" aria-label={section.title}>
      <div>
        <h2 className="text-base font-semibold">
          {section.collapsed ? (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1 inline-flex items-center gap-1 rounded-md pr-2 hover:text-accent">
              <Chevron className="size-4 text-muted" /> {section.title}
            </button>
          ) : (
            section.title
          )}
        </h2>
        {section.help && <p className="text-sm text-muted">{section.help}</p>}
      </div>
      {open && <PanelGrid dashboard={dashboard} panels={section.panels} vars={vars} rangeSeconds={rangeSeconds} />}
    </section>
  );
}

/** Contents lists a long dashboard's sections, to go straight to one; a folded one opens. It stays in view on wide screens. */
function Contents({ sections }: { sections: SectionSpec[] }) {
  const { search } = useLocation();
  return (
    <nav
      aria-label="Sections"
      className="z-10 -mx-1 flex gap-1 overflow-x-auto px-1 py-1 text-sm whitespace-nowrap [scrollbar-width:none] md:sticky md:top-[var(--header-h,3rem)] md:bg-bg/85 md:backdrop-blur"
    >
      <span className="self-center pr-1 text-xs text-muted">On this page</span>
      {sections.map((s) => (
        <Link
          key={anchor(s)}
          to={{ search, hash: `#${anchor(s)}` }}
          className="rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-fg"
        >
          {s.title}
        </Link>
      ))}
    </nav>
  );
}

/** Open goes to the detail view of something typed in. */
function Open({ label, open }: { label: string; open: (value: string) => void }) {
  const [draft, setDraft] = useState("");
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) open(draft.trim());
      }}
    >
      <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={label} aria-label={label} className={`${field} ${fieldSm} w-44`} />
      <button type="submit" className={button("secondary", "sm")}>
        Open
      </button>
    </form>
  );
}

/** A list per variable with choices; a choice other than the default lives in the page address. */
function Choices({ variables, chosen, choose }: { variables: ChoiceVariable[]; chosen: Record<string, string>; choose: (v: ChoiceVariable, name: string) => void }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-3">
      {variables.map((v) => (
        <label key={v.name} className="flex min-w-0 items-center gap-2 text-sm text-muted">
          {v.title ?? v.name}
          <select value={chosen[v.name]} onChange={(e) => choose(v, e.target.value)} className={`${field} ${fieldSm} min-w-0`}>
            {v.choices.map((c) => (
              <option key={c.name} value={c.name}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
      ))}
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
