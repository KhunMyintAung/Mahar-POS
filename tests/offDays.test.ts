import { describe, expect, it } from "vitest";
import { countDays, dayKind, isOffDayDate, markOffDay, parseOffDays } from "@/lib/offDays";

describe("off days", () => {
  const active = new Set(["2026-11-01", "2026-11-03"]);

  it("a day with no business activity is closed without a manual mark", () => {
    expect(dayKind("2026-11-24", active, { weekly: [], days: [] })).toBe("off");
    expect(dayKind("2026-11-02", active, { weekly: [], days: [] })).toBe("off");
  });

  it("the weekly off day counts as off; worked on, it counts as open", () => {
    // 2026-11-01 is a Sunday with records, 2026-11-08 a Sunday without.
    const cfg = { weekly: [0], days: [] };
    expect(dayKind("2026-11-08", active, cfg)).toBe("off");
    expect(dayKind("2026-11-01", active, cfg)).toBe("open");
  });

  it("explicit closed overrides take priority over activity", () => {
    expect(dayKind("2026-11-01", active, { weekly: [], days: ["2026-11-01"] })).toBe("off");
  });

  it("explicit open overrides take priority over no records and the weekly schedule", () => {
    expect(dayKind("2026-11-08", active, { weekly: [0], days: [], openDays: ["2026-11-08"] })).toBe("open");
    expect(dayKind("2026-11-24", active, { weekly: [], days: [], openDays: ["2026-11-24"] })).toBe("open");
  });

  it("counts up to today only and retains the legacy count fields", () => {
    const c = countDays("2026-11-01", "2026-11-30", "2026-11-05", active, { weekly: [], days: ["2026-11-04"] });
    expect(c).toEqual({ open: 2, off: 3, none: 0, noneDates: [], offDates: ["2026-11-02", "2026-11-04", "2026-11-05"], openDates: ["2026-11-01", "2026-11-03"] });
  });

  it("supports marking open/closed and separately clearing the override", () => {
    const cfg = markOffDay({ weekly: [], days: [] }, "2026-11-24", true);
    expect(cfg.days).toEqual(["2026-11-24"]);
    const opened = markOffDay(cfg, "2026-11-24", false);
    expect(opened.days).toEqual([]);
    expect(opened.openDays).toEqual(["2026-11-24"]);
    expect(dayKind("2026-11-24", active, opened)).toBe("open");
    const automatic = markOffDay(opened, "2026-11-24", null);
    expect(automatic.openDays).toEqual([]);
    expect(dayKind("2026-11-24", active, automatic)).toBe("off");
    expect(markOffDay(opened, "2026-11-24", true).openDays).toEqual([]);
  });

  it("reads legacy settings and only real dates, resolves duplicates and conflicting overrides", () => {
    expect(parseOffDays({ weekly: [0, 9, 0, "x"], days: ["2026-11-04", "bad", "2026-02-30"] })).toEqual({ weekly: [0], days: ["2026-11-04"] });
    expect(parseOffDays({ weekly: [], days: ["2026-11-04"], openDays: ["2026-11-04", "2026-11-24", "2026-11-24", "2026-13-01"] })).toEqual({ weekly: [], days: ["2026-11-04"], openDays: ["2026-11-24"] });
    expect(parseOffDays(null)).toEqual({ weekly: [], days: [] });
  });

  it("iterates calendar dates including leap days without local clock shifts", () => {
    expect(countDays("2028-02-28", "2028-03-01", "2028-03-01", new Set(), { weekly: [], days: [] }).offDates).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(isOffDayDate("2028-02-29")).toBe(true);
    expect(isOffDayDate("2026-02-29")).toBe(false);
    expect(markOffDay({ weekly: [], days: [] }, "2026-02-30", true)).toEqual({ weekly: [], days: [] });
  });

  it("does not count reversed, future or invalid ranges", () => {
    for (const [from, to, today] of [["2026-11-25", "2026-11-24", "2026-11-29"], ["2026-12-01", "2026-12-31", "2026-11-29"], ["invalid", "2026-11-24", "2026-11-29"]]) {
      expect(countDays(from, to, today, active, { weekly: [], days: [] })).toMatchObject({ open: 0, off: 0, none: 0, offDates: [] });
    }
  });
});
