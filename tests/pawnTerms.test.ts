import { describe, expect, it } from "vitest";
import { DEFAULT_PAWN_TERMS, maxPawnPrincipal, parsePawnSettings, pawnDueDate, pawnInterest, pawnSettingsSchema, pawnInterestDiscount, pawnInterestDue, pawnTopUpHeadroom } from "@/lib/pawnTerms";

describe("pawn terms", () => {
  it.each([
    ["2026-12-13", "2027-01-13"],
    ["2026-01-31", "2026-02-28"],
    ["2028-01-31", "2028-02-29"],
    ["2026-05-31", "2026-06-30"],
  ])("gives %s one calendar month through %s", (intakeDate, due) => {
    expect(pawnDueDate(intakeDate)).toBe(due);
  });

  it("never rounds an advance up beyond two-thirds", () => {
    expect(maxPawnPrincipal(300_000_00n)).toBe(200_000_00n);
    expect(maxPawnPrincipal(100n)).toBe(66n);
  });

  it("starts disabled and validates the early redemption window and rates", () => {
    expect(parsePawnSettings(undefined)).toEqual({ enabled: false, ...DEFAULT_PAWN_TERMS });
    expect(pawnSettingsSchema.safeParse({ enabled: true, ...DEFAULT_PAWN_TERMS, termDays: 7 }).success).toBe(false);
    expect(pawnSettingsSchema.safeParse({ enabled: true, ...DEFAULT_PAWN_TERMS, monthlyRateBps: 499 }).success).toBe(false);
  });

  it("supports a fixed deadline, custom advance percentage and fractional interest", () => {
    expect(pawnDueDate("2026-12-13", 25)).toBe("2027-01-07");
    expect(maxPawnPrincipal(200_000_00n, 6000)).toBe(120_000_00n);
    expect(pawnInterest(120_000_00n, "2026-12-13", "2026-12-23", { earlyRateBps: 425, monthlyRateBps: 850, earlyDays: 10 })).toBe(5_100_00n);
  });

  it.each([
    ["2026-12-13", 10_000_00n],
    ["2026-12-28", 10_000_00n],
    ["2026-12-29", 20_000_00n],
    ["2027-01-20", 20_000_00n],
  ])("applies the agreed interest on %s", (redeemDate, interest) => {
    expect(pawnInterest(200_000_00n, "2026-12-13", redeemDate)).toBe(interest);
  });

  it("computes top-up headroom and interest on the topped-up principal", () => {
    const pawn = { marketValue: 500_000_00n, principal: 100_000_00n, advanceLimitBps: null };
    expect(pawnTopUpHeadroom(pawn)).toBe(23_333_333n);
    expect(pawnTopUpHeadroom({ ...pawn, principal: 400_000_00n })).toBe(0n);
    const topped = { ...DEFAULT_PAWN_TERMS, principal: 250_000_00n, date: "2026-12-13", periodInterestPaid: 10_000_00n };
    // 10% of 250,000 less the 10,000 already paid on the original advance.
    expect(pawnInterestDue(topped)).toBe(15_000_00n);
    expect(pawnInterest(250_000_00n, "2026-12-13", "2026-12-20")).toBe(12_500_00n);
  });
  it("allows any interest amount at redemption, below or above calculated", () => {
    expect(pawnInterestDiscount(500_000n, 500_000n)).toBe(0n);
    expect(pawnInterestDiscount(500_000n, 300_000n)).toBe(200_000n);
    expect(pawnInterestDiscount(500_000n, 0n)).toBe(500_000n);
    expect(pawnInterestDiscount(500_000n, 500_001n)).toBe(0n);
    expect(pawnInterestDiscount(500_000n, 900_000n)).toBe(0n);
    expect(pawnInterestDiscount(500_000n, -1n)).toBeNull();
  });
});
