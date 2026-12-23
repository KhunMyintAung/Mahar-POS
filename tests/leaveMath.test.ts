import { describe, expect, it } from "vitest";
import { leaveDates, leaveRangeError, leaveSummary } from "@/lib/leaveMath";

describe("leave dates", () => {
  it("lists a range inclusive, across months", () => {
    expect(leaveDates("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(leaveDates("2026-12-02", "2026-12-01")).toEqual([]);
  });
});

describe("leave allowance", () => {
  it("shows used, pending and remaining for month and year", () => {
    const s = leaveSummary({
      perYear: 12, perMonth: 1, month: "2026-12",
      usedDates: ["2026-01-05", "2026-12-01"], pendingDates: ["2026-12-20"],
    });
    expect(s).toMatchObject({ usedYear: 2, usedMonth: 1, pendingYear: 1, remainingYear: 9, remainingMonth: 0 });
  });
  it("blocks over the month and year allowance", () => {
    expect(leaveRangeError({ perYear: 12, perMonth: 1, dates: ["2026-12-02"], usedDates: ["2026-12-01"], pendingDates: [] })).toMatch(/2026-12/);
    expect(leaveRangeError({ perYear: 2, perMonth: 5, dates: ["2026-12-02"], usedDates: ["2026-01-01", "2026-02-01"], pendingDates: [] })).toMatch(/2026/);
    expect(leaveRangeError({ perYear: 12, perMonth: 1, dates: ["2026-12-02"], usedDates: [], pendingDates: [] })).toBeNull();
  });
});

