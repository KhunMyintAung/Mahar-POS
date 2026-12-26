import { describe, expect, it } from "vitest";
import { shopAddressLine } from "@/lib/shopAddress";
import { buildTextReceipt } from "@/lib/thermalReceipt";
import { paySlipHtml } from "@/lib/payrollMath";

describe("shopAddressLine", () => {
  it("prints the address with the city after it", () => {
    expect(shopAddressLine({ address: "Taunggyi-Loikaw main road", city: "Hsihseng" }))
      .toBe("Taunggyi-Loikaw main road, Hsihseng");
  });

  it("does not repeat a city the address already names", () => {
    expect(shopAddressLine({ address: "Main road, Hsihseng", city: "Hsihseng" }))
      .toBe("Main road, Hsihseng");
  });

  it("falls back to the city alone, and to nothing when both are empty", () => {
    expect(shopAddressLine({ address: "  ", city: "Hsihseng" })).toBe("Hsihseng");
    expect(shopAddressLine({ address: null, city: null })).toBeUndefined();
    expect(shopAddressLine(null)).toBeUndefined();
  });

  it("reaches the text slip and the pay slip", () => {
    const address = shopAddressLine({ address: "Main road", city: "Hsihseng" });
    const text = buildTextReceipt({
      txnNo: "SAL-1", at: "2026-12-26T00:00:00.000Z", shopName: "Shop",
      shopAddress: address, lines: [], subtotal: 0, discount: 0,
      total: 0, paid: 0, change: 0, credit: 0,
    });
    expect(text).toContain("Main road, Hsihseng");

    const html = paySlipHtml({
      shopName: "Shop", shopAddress: address, shopPhone: "09-1",
      staffName: "A", month: "2026-12", currency: "MMK",
      basic: 0n, attendanceBonus: 0n, absentDays: 0, absentDeduction: 0n,
      otherBonus: 0n, advance: 0n, commission: 0n, otherDeduction: 0n,
      deposit: 0n, net: 0n,
      guarantee: { previous: 0n, currentMonth: 0n, withdrawn: 0n, remaining: 0n },
    }, "en");
    expect(html).toContain("09-1 · Main road, Hsihseng");
  });
});
