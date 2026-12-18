import { describe, expect, it } from "vitest";
import { partnerSettlementSummary } from "../src/lib/partnerSettlementSummary";
import { parsePartnerShopSettings } from "../src/lib/partnerShopSettings";

describe("Partner Shops", () => {
  it("defaults to hidden and requires approval for new jobs", () => {
    expect(parsePartnerShopSettings(undefined)).toEqual({ enabled: false, approvalRequired: true });
    expect(parsePartnerShopSettings({ enabled: "true" }).enabled).toBe(false);
    expect(parsePartnerShopSettings({ enabled: true, approvalRequired: false }))
      .toEqual({ enabled: true, approvalRequired: false });
  });

  it("reconciles earlier charges with cash received this month in exact minor units", () => {
    // December in Yangon starts at 17:30 UTC on the previous calendar date.
    const period = { gte: new Date("2026-11-30T17:30:00Z"), lt: new Date("2026-12-31T17:30:00Z") };
    const summary = partnerSettlementSummary([
      { deliveredAt: "2026-11-30T17:29:59Z", amount: 7_600_050n },
      { deliveredAt: "2026-11-30T17:30:00Z", amount: 19_000_000n },
      { deliveredAt: "2026-12-31T17:30:00Z", amount: 1_000_000n },
    ], [
      { paidAt: "2026-12-02T04:00:00Z", amount: "7600050", wallet: "Cash" },
      { paidAt: "2026-12-10T04:00:00Z", amount: "5000000", wallet: "KBZPay" },
      { paidAt: "2026-12-31T17:30:00Z", amount: "14000000", wallet: "KBZPay" },
    ], period);

    expect(summary).toEqual({
      opening: 7_600_050n, billed: 19_000_000n, received: 12_600_050n, closing: 14_000_000n,
      byWallet: new Map([["Cash", 7_600_050n], ["KBZPay", 5_000_000n]]),
    });
  });
});
