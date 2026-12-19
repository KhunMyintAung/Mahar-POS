import { describe, expect, it } from "vitest";
import { billerDelta, reportRow, reportTotals } from "@/lib/billerAudit";

const sums = (kind: string, face: bigint, extra: Partial<{ commission: bigint; cash: bigint; profit: bigint; count: number }> = {}) => ({
  kind, face, commission: 0n, cash: 0n, profit: 0n, count: 1, ...extra,
});

describe("billerDelta", () => {
  it("top-up adds, sale subtracts less commission, adjust is signed", () => {
    expect(billerDelta({ kind: "TOPUP", faceAmount: 100000n, commission: 0n })).toBe(100000n);
    expect(billerDelta({ kind: "SALE", faceAmount: 10000n, commission: 200n })).toBe(-9800n);
    expect(billerDelta({ kind: "ADJUST", faceAmount: -500n, commission: 0n })).toBe(-500n);
  });
});

describe("reportRow", () => {
  it("opening carries prior movements, closing reconciles", () => {
    const row = reportRow(
      { id: "b1", name: "MPT", openingBalance: 50000n, currentBalance: 132000n },
      [sums("TOPUP", 100000n), sums("SALE", 30000n, { commission: 600n })],
      [
        sums("TOPUP", 50000n, { cash: 47000n, profit: 3000n, count: 2 }),
        sums("SALE", 40000n, { commission: 800n, cash: 40000n, profit: 800n, count: 5 }),
        sums("ADJUST", 1000n),
      ],
    );
    expect(row.opening).toBe(120600n);
    expect(row.closing).toBe(132400n);
    expect(row.cashIn).toBe(40000n);
    expect(row.cashOut).toBe(47000n);
    expect(row.profit).toBe(3800n);
    expect(row.count).toBe(8);
  });

  it("totals add rows up", () => {
    const a = reportRow({ id: "a", name: "A", openingBalance: 0n, currentBalance: 10n }, [], [sums("TOPUP", 10n)]);
    const b = reportRow({ id: "b", name: "B", openingBalance: 5n, currentBalance: 3n }, [], [sums("SALE", 2n)]);
    const t = reportTotals([a, b]);
    expect(t.opening).toBe(5n);
    expect(t.closing).toBe(13n);
    expect(t.count).toBe(2);
  });
});
