import { describe, expect, it } from "vitest";
import type { RepairVoucherData } from "@/components/RepairVoucher";
import { buildRepairVoucherHtml } from "@/lib/slipPrint";

const voucher: RepairVoucherData = {
  jobNo: "MS-TEST-01",
  at: "2026-12-05T04:00:00.000Z",
  shopName: "Mahar Shwe Mobile",
  customerName: "Ko Aung",
  deviceBrand: "Vivo",
  deviceModel: "Y11",
  problem: "Check display",
  status: "RECEIVED",
  estimatedCost: 25000,
  finalCost: 0,
  paidAmount: 5000,
  currency: "MMK",
  language: "en",
  terms: ["Keep the voucher"],
};

describe("repair voucher HTML preview", () => {
  it("uses the desktop print markup and only omits its auto-print script", async () => {
    const preview = await buildRepairVoucherHtml(voucher, { preview: true });
    const print = await buildRepairVoucherHtml(voucher);
    const printWithoutAutoPrint = print.replace(/<script>[\s\S]*?<\/script>/g, "");

    expect(preview).toBe(printWithoutAutoPrint);
    expect(preview).toContain("MS-TEST-01");
    expect(preview).toContain("Check display");
    expect(print).toContain("window.print()");
  });
});
