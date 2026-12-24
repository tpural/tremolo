import { describe, expect, it } from "vitest";
import { refreshFor } from "./refresh";

describe("refreshFor", () => {
  it("polls long ranges less often", () => {
    expect([900, 3600, 6 * 3600, 86_400, 7 * 86_400, 30 * 86_400].map(refreshFor)).toEqual([
      30_000, 30_000, 60_000, 60_000, 300_000, 900_000,
    ]);
  });
});
