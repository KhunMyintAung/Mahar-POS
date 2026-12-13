import { describe, expect, it } from "vitest";
import { maxPawnPrincipal, pawnDueDate, pawnInterest } from "@/lib/pawnTerms";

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

  it.each([
    ["2026-12-13", 10_000_00n],
    ["2026-12-28", 10_000_00n],
    ["2026-12-29", 20_000_00n],
    ["2027-01-20", 20_000_00n],
  ])("applies the agreed interest on %s", (redeemDate, interest) => {
    expect(pawnInterest(200_000_00n, "2026-12-13", redeemDate)).toBe(interest);
  });
});
