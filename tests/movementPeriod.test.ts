import { describe, expect, it } from "vitest";
import { businessDateOf } from "@/lib/dates";
import { filterByBusinessPeriod, inBusinessPeriod } from "@/lib/movementPeriod";

/** 12:27 in Yangon on 28 Nov 2026, and 00:30 the same morning (still 27 Nov in UTC). */
const noon = new Date("2026-11-28T05:57:00.000Z");
const early = new Date("2026-11-27T18:00:00.000Z");
const nextDay = new Date("2026-11-28T18:00:00.000Z");

describe("stock movements day and month", () => {
  it("prints 28 Nov for both a midday sale and one just after Yangon midnight", () => {
    expect(businessDateOf(noon)).toBe("2026-11-28");
    expect(businessDateOf(early)).toBe("2026-11-28");
    expect(businessDateOf(nextDay)).toBe("2026-11-29");
  });

  it("keeps the same rows on that calendar day and in that month", () => {
    const rows = [
      { id: "early", createdAt: early },
      { id: "noon", createdAt: noon },
      { id: "next", createdAt: nextDay },
    ];
    expect(inBusinessPeriod(noon, "2026-11-28")).toBe(true);
    expect(inBusinessPeriod(early, "2026-11-28")).toBe(true);
    expect(inBusinessPeriod(noon, "11/28/2026")).toBe(true);
    expect(inBusinessPeriod(nextDay, "2026-11-28")).toBe(false);

    const day = filterByBusinessPeriod(rows, "2026-11-28").map((row) => row.id);
    const month = filterByBusinessPeriod(rows, "2026-11").map((row) => row.id);
    expect(day).toEqual(["early", "noon"]);
    expect(month).toEqual(expect.arrayContaining(day));
    expect(month).toContain("next");
  });
});
