import { afterEach, describe, expect, it } from "vitest";
import { buildTextReceipt, buildTextRepair, rawbtUrl, WIDTH_80MM } from "@/lib/thermalReceipt";
import { setShopZone } from "@/lib/dates";
import { voucherText } from "@/lib/repairVoucherText";
import type { ReceiptData } from "@/components/SaleReceipt";
import type { RepairVoucherData } from "@/components/RepairVoucher";

const sale: ReceiptData = {
  txnNo: "TH-001", at: "2026-11-28T17:15:00Z", shopName: "ร้านมหาร์", currency: "THB",
  lines: [{ name: "สายชาร์จ", quantity: 1, unitPrice: 123.45 }],
  subtotal: 123.45, discount: 0, total: 123.45, paid: 200, change: 76.55, credit: 0,
};
const repair: RepairVoucherData = {
  jobNo: "TH-R001", at: sale.at, shopName: sale.shopName, currency: "THB", language: "th",
  deviceBrand: "Samsung", deviceModel: "A54", problem: "จอแตก", status: "RECEIVED",
  estimatedCost: 1000.5, finalCost: 0, paidAmount: 200.25,
};
afterEach(() => setShopZone(null));

describe("phone receipt locale compatibility", () => {
  it("prints Thai sales in baht without losing satang", () => {
    setShopZone("Asia/Bangkok");
    const text = buildTextReceipt(sale, WIDTH_80MM);
    expect(text).toContain("ยอดรวม");
    expect(text).toContain("123.45 THB");
    expect(text).toContain("76.55");
    expect(text).toContain("ขอบคุณที่ใช้บริการ");
    expect(text).not.toContain("Subtotal");
    expect(text).not.toContain("MMK");
    expect(text).toContain("29/11/2026");
  });

  it("keeps Thai repair language, currency and Bangkok business date", () => {
    setShopZone("Asia/Bangkok");
    const text = buildTextRepair(repair, WIDTH_80MM);
    expect(text).toContain(voucherText("th").voucherTitle);
    expect(text).toContain("2026-11-29");
    expect(text).toContain("1,000.50 THB");
    expect(text).toContain("200.25 THB");
    expect(text).toContain("800.25 THB");
    expect(text).not.toContain("MMK");
    expect(buildTextRepair({ ...repair, language: "en" }, WIDTH_80MM)).toContain("Repair Voucher");
  });

  it("encodes Thai unchanged after RawBT's raw Unicode selector", () => {
    const text = buildTextReceipt(sale, WIDTH_80MM);
    const encoded = rawbtUrl(text).slice("rawbt:base64,".length);
    const bytes = Buffer.from(encoded, "base64");
    expect([...bytes.subarray(0, 3)]).toEqual([0x1b, 0x74, 0xff]);
    expect(bytes.subarray(3).toString("utf8")).toBe(text);
  });

  it("also retains USD cents and existing English sale labels", () => {
    const text = buildTextReceipt({ ...sale, currency: "USD" }, WIDTH_80MM);
    expect(text).toContain("123.45 USD");
    expect(text).toContain("Subtotal");
    expect(text).toContain("Total");
  });

  it("follows the app language, so a Myanmar screen is a Myanmar slip", () => {
    const previous = globalThis.localStorage;
    const stored = new Map<string, string>([["wn-language", "mm"]]);
    globalThis.localStorage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    } as Storage;
    try {
      const text = buildTextReceipt({ ...sale, currency: "USD", shopName: "Shop" }, WIDTH_80MM);
      expect(text).toContain("အရောင်း ပြေစာ");
      expect(text).toContain("စုစုပေါင်း");
      expect(text).toContain("123.45 USD");
      expect(text).not.toContain("Subtotal");
      expect(text).not.toContain("Thank you");
      expect(text).not.toContain("TOTAL");
    } finally {
      if (previous) globalThis.localStorage = previous;
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });
});
