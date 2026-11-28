import { describe, expect, it } from "vitest";
import { onBusinessDay, sumWalletDay, walletDayFetchRange } from "@/lib/walletDay";

describe("wallet day money in", () => {
  it("counts a till sale as money in on that business day", () => {
    const saleAt = new Date("2026-11-28T05:57:00.000Z");
    expect(onBusinessDay(saleAt, "2026-11-28")).toBe(true);
    expect(onBusinessDay(saleAt, "11/28/2026")).toBe(true);
    const range = walletDayFetchRange("11/28/2026");
    expect(range).not.toBeNull();
    expect(saleAt >= range!.gte && saleAt < range!.lt).toBe(true);

    const totals = sumWalletDay([
      { direction: "DEBIT", amount: 187_800_00n, refType: "SALE", currency: "MMK" },
    ]);
    expect(totals.MMK.moneyIn).toBe(187_800_00n);
    expect(totals.MMK.salesIn).toBe(187_800_00n);
    expect(totals.MMK.moneyOut).toBe(0n);
  });
});
