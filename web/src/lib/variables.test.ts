import { describe, expect, it } from "vitest";
import type { ChoiceVariable, Panel } from "./api";
import { choiceVariables, fillChoices, pick, usesVariable, withChoices } from "./variables";

const level: ChoiceVariable = {
  name: "level",
  title: "Show",
  choices: [
    { name: "all", title: "Everything", query: "*" },
    { name: "errors", title: "Only errors", query: 'level:in("error", "fatal")' },
  ],
};
const panel = (query: string): Panel => ({ title: "x", type: "logs", query, width: 6 });

describe("choices", () => {
  it("falls back to the first choice", () => {
    expect(pick(level, "errors").title).toBe("Only errors");
    for (const name of [null, undefined, "", "gone", "* or secret:*"]) expect(pick(level, name).name).toBe("all");
  });

  it("tells them from variables that take text", () => {
    expect(choiceVariables(["ip", level])).toEqual([level]);
    expect(choiceVariables()).toEqual([]);
  });

  it("puts the query in as written, everywhere on the page, and nothing from the address", () => {
    const check = { title: "c", query: "$level", problem: "p" };
    const page = { panels: [panel('$level ip:="$ip" $levels'), { ...panel(""), checks: [check] }], sections: [{ title: "s", panels: [panel("a $level")] }] };
    const got = fillChoices(page, [level], { level: "errors" });
    expect(got.panels[0].query).toBe('level:in("error", "fatal") ip:="$ip" $levels');
    expect(got.panels[1].checks?.[0].query).toBe('level:in("error", "fatal")');
    expect(got.sections?.[0].panels[0].query).toBe('a level:in("error", "fatal")');
    expect(fillChoices(page, [level], { level: "secret:*" }).sections?.[0].panels[0].query).toBe("a *");
    expect(fillChoices(page, [], {})).toBe(page);
  });

  it("finds whether a page uses one", () => {
    expect(usesVariable({ panels: [panel("$levels")] }, "level")).toBe(false);
    expect(usesVariable({ panels: [], sections: [{ title: "s", panels: [panel("x $level")] }] }, "level")).toBe(true);
  });
});

describe("withChoices", () => {
  it("keeps them in links to the same page only", () => {
    const picked = { level: "errors" };
    expect(withChoices("?ip=1.2.3.4", "/d/a", picked)).toBe("?ip=1.2.3.4&level=errors");
    expect(withChoices("/d/a", "/d/a", picked)).toBe("/d/a?level=errors");
    expect(withChoices("/d/b?ip=1", "/d/a", picked)).toBe("/d/b?ip=1");
    expect(withChoices("?level=all", "/d/a", picked)).toBe("?level=all");
    expect(withChoices("?ip=1", "/d/a", {})).toBe("?ip=1");
  });
});
