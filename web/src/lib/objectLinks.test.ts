import { describe, expect, it } from "vitest";
import { labelLink, ruleLink } from "./objectLinks";

describe("object links", () => {
  it("links host labels to the host's page", () => {
    expect(labelLink("host", "gpu01")).toBe("/hosts/gpu01");
    expect(labelLink("node", "pi 1")).toBe("/hosts/pi%201");
    expect(labelLink("namespace", "dagster")).toBeUndefined();
    expect(labelLink("host", "")).toBeUndefined();
  });
  it("links rules", () => {
    expect(ruleLink("disk-full")).toBe("/rules/disk-full");
  });
});
