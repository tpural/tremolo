import { describe, expect, it } from "vitest";
import { readURL } from "./api";

describe("readURL", () => {
  it("reads raw without a panel, as before", () => {
    expect(readURL("logs/query", { query: "a b", limit: "5" })).toBe("/api/logs/query?query=a+b&limit=5");
  });
  it("goes through the dashboard for a panel, naming its variables and range", () => {
    expect(readURL("metrics/query_range", { query: "up" }, { dashboard: "ssh sensor", vars: { ip: 'x" or *', kind: "cmd" }, rangeSeconds: 3600 })).toBe(
      "/api/dashboards/ssh%20sensor/metrics/query_range?query=up&range=3600&var-ip=x%22+or+*&var-kind=cmd",
    );
  });
});
