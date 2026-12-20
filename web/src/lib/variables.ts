import type { ChoiceVariable, Panel, Section, Variable } from "./api";

/** choiceVariables are the variables picked from a list, not typed in. */
export function choiceVariables(variables: Variable[] = []): ChoiceVariable[] {
  return variables.filter((v) => typeof v !== "string");
}

/** pick returns the choice with a name, or the default when there's none. */
export function pick(v: ChoiceVariable, name: string | null | undefined) {
  return v.choices.find((c) => c.name === name) ?? v.choices[0];
}

type Page = { panels: Panel[]; sections?: Section[] };

const uses = (query: string | undefined, name: string) => new RegExp(`\\$${name}(?!\\w)`).test(query ?? "");

/** usesVariable reports whether any of a page's queries has $name. */
export function usesVariable(page: Page, name: string): boolean {
  return [...page.panels, ...(page.sections ?? []).flatMap((s) => s.panels)].some((p) => uses(p.query, name) || p.checks?.some((c) => uses(c.query, name)));
}

/**
 * fillChoices puts each choice's query in a page's panels, as it's written.
 * Only the choice's name comes from the page's address, never its query.
 */
export function fillChoices<T extends Page>(page: T, variables: ChoiceVariable[], picked: Record<string, string>): T {
  if (!variables.length) return page;
  const queries = Object.fromEntries(variables.map((v) => [v.name, pick(v, picked[v.name]).query]));
  const fill = (q: string) => q?.replace(/\$(\w+)/g, (m, k: string) => (Object.hasOwn(queries, k) ? queries[k] : m));
  const panels = (list: Panel[]) => list.map((p) => ({ ...p, query: fill(p.query), checks: p.checks?.map((c) => ({ ...c, query: fill(c.query) })) }));
  return { ...page, panels: panels(page.panels), sections: page.sections?.map((s) => ({ ...s, panels: panels(s.panels) })) };
}

/** withChoices keeps the choices made in a link that stays on this page. */
export function withChoices(to: string, pathname: string, picked: Record<string, string>): string {
  const [path, query = ""] = to.split("?");
  if (path !== "" && path !== pathname) return to;
  const has = new URLSearchParams(query);
  const add = new URLSearchParams(Object.entries(picked).filter(([k]) => !has.has(k)));
  return add.size ? `${to}${to.includes("?") ? "&" : "?"}${add}` : to;
}
