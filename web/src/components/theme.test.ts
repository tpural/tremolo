import { describe, expect, it } from "vitest";
import css from "../index.css?raw";

function block(start: string): Map<string, string> {
  const from = css.indexOf(start);
  const body = css.slice(css.indexOf("{", from + start.length - 1) + 1, css.indexOf("}", from));
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

describe("theme tokens", () => {
  const light = block(":root {");
  const systemDark = block(':root:not([data-theme="light"]) {');
  const chosenDark = block(':root[data-theme="dark"] {');

  it("has the same dark values for the system setting and a dark choice", () => {
    expect([...chosenDark]).toEqual([...systemDark]);
  });

  it("gives every colour a dark value", () => {
    const colours = [...light.keys()].filter((k) => light.get(k)!.startsWith("#"));
    expect(colours.filter((k) => !chosenDark.has(k))).toEqual([]);
  });

  it("keeps colours as six-digit hex, which charts add alpha to", () => {
    for (const [k, v] of [...light, ...chosenDark]) if (v.startsWith("#")) expect(v, k).toMatch(/^#[0-9a-f]{6}$/);
  });
});
