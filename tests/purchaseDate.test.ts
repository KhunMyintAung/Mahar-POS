import { describe, expect, it } from "vitest";
import { purchaseDateNote, resolvePurchaseDate } from "../src/lib/purchaseDate";

describe("purchase entry date", () => {
  const today = "2026-12-20";
  it("records today when no date is given", () => {
    expect(resolvePurchaseDate(undefined, today)).toEqual({
      date: today, requestedDate: today, dateAdjusted: false,
    });
  });
  it("never backdates to the day the goods were bought", () => {
    expect(resolvePurchaseDate("2026-12-19", today)).toEqual({
      date: today, requestedDate: "2026-12-19", dateAdjusted: true,
    });
  });
  it("never future-dates", () => {
    expect(resolvePurchaseDate("2026-12-21", today).date).toBe(today);
    expect(resolvePurchaseDate("2026-12-21", today).dateAdjusted).toBe(true);
  });
  it("keeps today unadjusted and explains an adjustment", () => {
    expect(resolvePurchaseDate(today, today).dateAdjusted).toBe(false);
    expect(purchaseDateNote("2026-12-19", today)).toMatch(/recorded on 2026-12-20/);
  });
});
