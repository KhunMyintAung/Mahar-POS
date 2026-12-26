import { describe, expect, it } from "vitest";
import { isNewYearSeason } from "@/lib/newYear";

describe("new year theme window", () => {
  it("runs 26 Dec to 2 Jan only", () => {
    expect(isNewYearSeason(new Date(2026, 11, 25))).toBe(false);
    expect(isNewYearSeason(new Date(2026, 11, 26))).toBe(true);
    expect(isNewYearSeason(new Date(2026, 11, 31))).toBe(true);
    expect(isNewYearSeason(new Date(2027, 0, 1))).toBe(true);
    expect(isNewYearSeason(new Date(2027, 0, 2))).toBe(true);
    expect(isNewYearSeason(new Date(2027, 0, 3))).toBe(false);
  });
});
