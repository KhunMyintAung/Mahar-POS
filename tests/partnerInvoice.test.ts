import { describe, expect, it } from "vitest";
import {
  partnerInvoiceDate, partnerInvoiceHtml, partnerInvoiceNo, partnerInvoicePeriod,
  partnerInvoiceTotal, type PartnerInvoiceData,
} from "../src/lib/partnerInvoice";

const invoice: PartnerInvoiceData = {
  invoiceNo: "INV-THELIGHT-20261231",
  issuedAt: "2026-12-31T03:00:00.000Z",
  partner: "The Light",
  status: "unpaid",
  currency: "MMK",
  shop: { name: "Mahar Shwe Mobile", phone: "09778394052", city: "Hsi Hseng" },
  lines: [
    { no: "TL0168", receivedAt: "2026-12-30T03:00:00.000Z", owner: "THe Light", model: "Vivo Y90", repair: "Battery Soucket", amount: "500000" },
    { no: "TL0144", receivedAt: "2026-12-09T03:00:00.000Z", owner: "Mg Kyaw", model: "Redmi 7A", repair: "Charger", amount: "800000" },
  ],
};

describe("partner invoice sheet", () => {
  it("numbers the invoice by partner and issue day", () => {
    expect(partnerInvoiceNo("The Light", invoice.issuedAt)).toBe("INV-THELIGHT-20261231");
    expect(partnerInvoiceNo("ဆီဆိုင်", invoice.issuedAt)).toBe("INV-PARTNER-20261231");
  });

  it("totals minor units and spans the intake period", () => {
    expect(partnerInvoiceTotal(invoice.lines)).toBe(1300000n);
    expect(partnerInvoicePeriod(invoice.lines)).toEqual({ from: "2026-12-09", to: "2026-12-30" });
    expect(partnerInvoicePeriod([])).toBeNull();
  });

  it("writes the issue date in Myanmar digits", () => {
    expect(partnerInvoiceDate(invoice.issuedAt)).toBe("၃၁ ဒီဇင်ဘာ ၂၀၂၆");
  });

  it("renders the approved sheet: header, cards, sorted table, note, total, footer", () => {
    const html = partnerInvoiceHtml(invoice);
    expect(html).toContain("ငွေတောင်းခံလွှာ");
    expect(html).toContain("INVOICE");
    expect(html).toContain("ငွေမရှင်းရသေး");
    expect(html).toContain("The Light ဆိုင်");
    expect(html).toContain("INV-THELIGHT-20261231");
    expect(html).toContain("09/12/2026 – 30/12/2026");
    expect(html).toContain("Phone Model");
    // Oldest job first, as on the sheet.
    expect(html.indexOf("TL0144")).toBeLessThan(html.indexOf("TL0168"));
    expect(html).toContain("8,000");
    expect(html).toContain("တောင်းခံငွေ");
    expect(html).toContain("13,000");
    expect(html).toContain("Mahar Shwe Mobile · 09778394052 · Hsi Hseng");
  });

  it("marks a settlement sheet paid and escapes partner text", () => {
    const html = partnerInvoiceHtml({
      ...invoice, status: "paid", invoiceNo: "PS-0001",
      lines: [{ ...invoice.lines[0], owner: "<b>x</b>" }],
    });
    expect(html).toContain("ငွေရှင်းပြီး");
    expect(html).toContain("ရှင်းပြီးငွေ");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
  });
});
