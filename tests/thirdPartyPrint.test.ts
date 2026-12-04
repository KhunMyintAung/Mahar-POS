import { describe, expect, it } from "vitest";
import { buildTextRepair, buildTextReceipt, rawbtUrl, WIDTH_80MM } from "@/lib/thermalReceipt";
import type { ReceiptData } from "@/components/SaleReceipt";
import type { RepairVoucherData } from "@/components/RepairVoucher";
import { htmlToSlipText, parseThirdPartyPrint, selectPrintPath } from "@/lib/thirdPartyPrint";
import { phoneDelivery } from "@/lib/thirdPartyPrintSend";

const sale: ReceiptData = {
  txnNo: "SAL-1", at: "2026-08-13T07:20:00.000Z", shopName: "Mahar Shwe Mobile",
  customerName: undefined, cashierName: "Aung",
  lines: [{ name: "LCD", quantity: 1, unitPrice: 15000 }],
  subtotal: 15000, discount: 0, total: 15000, paid: 15000, change: 0, credit: 0,
};

describe("third-party print setting", () => {
  it("stays off until the shop turns it on, whatever the shop type", () => {
    expect(parseThirdPartyPrint(undefined)).toEqual({ enabled: false, app: "rawbt" });
    // A mini mart saves the same setting a phone shop does. Nothing strips it.
    const miniMart = parseThirdPartyPrint({ enabled: true, app: "share" });
    expect(miniMart).toEqual({ enabled: true, app: "share" });
    expect(parseThirdPartyPrint({ enabled: true, app: "something-else" }).app).toBe("rawbt");
  });

  it("uses the print app on a phone, the old window on a computer, and Cloud Print first", () => {
    const on = parseThirdPartyPrint({ enabled: true, app: "rawbt" });
    expect(selectPrintPath({ enabled: on.enabled, phone: true, cloudPrint: false })).toBe("print-app");
    expect(selectPrintPath({ enabled: on.enabled, phone: false, cloudPrint: false })).toBe("browser");
    expect(selectPrintPath({ enabled: on.enabled, phone: true, cloudPrint: true })).toBe("cloud");
    expect(selectPrintPath({ enabled: on.enabled, phone: false, cloudPrint: true })).toBe("cloud");
    expect(selectPrintPath({ enabled: false, phone: true, cloudPrint: false })).toBe("browser");
  });

  it("hands RawBT the slip as a link, with every item still in the text", () => {
    const text = buildTextReceipt(sale);
    expect(text).toContain("LCD");
    expect(text).toContain("15,000");
    expect(rawbtUrl(text).startsWith("rawbt:base64,")).toBe(true);
  });

  it("turns a slip page into text without its script, and keeps both rows", () => {
    const html = `<style>body{color:red}</style><script>alert("secret")</script>
      <table><tr><td>LCD</td><td>1,500</td></tr><tr><td>Battery</td><td>800</td></tr></table>`;
    const text = htmlToSlipText(html);
    expect(text).not.toContain("alert");
    expect(text).not.toContain("color:red");
    expect(text).toContain("LCD");
    expect(text).toContain("Battery");
    expect(text).toContain("1,500");
    expect(text).toContain("800");
  });
});

describe("phone picture delivery", () => {
  it("shares a picture on iPhone and on Android Share, and sends RawBT the raster on Android", () => {
    expect(phoneDelivery({ ios: true, app: "rawbt" })).toBe("image-share");
    expect(phoneDelivery({ ios: true, app: "share" })).toBe("image-share");
    expect(phoneDelivery({ ios: false, app: "share" })).toBe("image-share");
    expect(phoneDelivery({ ios: false, app: "rawbt" })).toBe("rawbt-image");
  });
});

describe("repair ticket text", () => {
  const ticket: RepairVoucherData = {
    jobNo: "MS0012", at: "2026-08-13T07:20:00.000Z", shopName: "Mahar Shwe Mobile",
    customerName: "Ko Aung", deviceBrand: "Vivo", deviceModel: "Y17s",
    problem: "No display", status: "RECEIVED", estimatedCost: 25000, finalCost: 0, paidAmount: 5000,
  };

  it("names the job, the device and what is still to pay", () => {
    const text = buildTextRepair(ticket);
    expect(text).toContain("MS0012");
    expect(text).toContain("Vivo Y17s");
    expect(text).toContain("No display");
    expect(text).toContain("25,000");
    expect(text).toContain("5,000");
    for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
  });
});
