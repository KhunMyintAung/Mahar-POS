import { describe, expect, it } from "vitest";
import { a5InvoiceDate, a5SaleReceiptHtml } from "@/lib/a5SaleReceipt";
import { receiptText } from "@/lib/saleReceiptText";
import type { ReceiptData } from "@/components/SaleReceipt";

const sale: ReceiptData = {
  txnNo: "261221-67623",
  at: "2026-12-21T06:56:00.000Z", // 01:26PM in Asia/Yangon
  shopName: "SUMO Mobile",
  shopSubtitle: "Mobile , Accessories & Sparepart",
  shopAddress: "နာရီစင်အနောက်ဘက်",
  shopPhone: "09 780 780 440 / 09 780 780 330",
  currency: "MMK",
  customerName: "OK MOBILE",
  customerAddress: "",
  cashierName: "KOPPA",
  lines: [
    { name: "KNIFE CIRCLE", quantity: 1, unitPrice: 3000 },
    { name: "PATTRUM BLUE", quantity: 1, unitPrice: 3500 },
    { name: "Huawei Y5/17 BAT", quantity: 1, unitPrice: 22500, note: "Y5P,Y5/18,Y6/19,Enjoy6S" },
  ],
  subtotal: 29000, discount: 0, total: 29000, paid: 29000, change: 0, credit: 0,
};

describe("A5 sale invoice form", () => {
  it("lays the sheet out as the shop invoice: header, voucher, meta, table, totals, signature", () => {
    const html = a5SaleReceiptHtml(sale, receiptText("en"));
    const order = [
      "SUMO Mobile", "Mobile , Accessories &amp; Sparepart", "09 780 780 440",
      "261221-67623", "Name", "OK MOBILE", "Address",
      "21-Dec-2026 01:26PM", "Cashier", "KOPPA",
      "<th>No</th><th>Particular</th><th>Quantity</th><th>Price</th><th>Amount</th>",
      "KNIFE CIRCLE", "3,000", "Huawei Y5/17 BAT", "22,500",
      "SIGNATURE", "Total", "29,000", "Paid", "Balance",
    ];
    let at = -1;
    for (const piece of order) {
      const next = html.indexOf(piece, at + 1);
      expect(next, piece).toBeGreaterThan(at);
      at = next;
    }
    // Paid in full still shows Balance 0, and no subtotal row on a plain sale.
    expect(html).toContain("<span>Balance</span><b>0</b>");
    expect(html).not.toContain("Subtotal");
  });

  it("keeps discount, tax, change and the owing balance on the form", () => {
    const html = a5SaleReceiptHtml(
      { ...sale, discount: 1000, taxAmount: 500, total: 28500, paid: 20000, credit: 8500 },
      receiptText("en"),
    );
    expect(html).toContain("<span>Subtotal</span><b>29,000</b>");
    expect(html).toContain("<span>Discount</span><b>-1,000</b>");
    expect(html).toContain("<span>Total</span><b>28,500</b>");
    expect(html).toContain("<span>Paid</span><b>20,000</b>");
    expect(html).toContain("<span>Balance</span><b>8,500</b>");
  });

  it("escapes shop and customer text", () => {
    const html = a5SaleReceiptHtml(
      { ...sale, shopName: "<b>Shop</b>", customerName: 'A & "B"' },
      receiptText("en"),
    );
    expect(html).not.toContain("<b>Shop</b>");
    expect(html).toContain("&lt;b&gt;Shop&lt;/b&gt;");
    expect(html).toContain("A &amp; &quot;B&quot;");
  });

  it("formats the date as on the sheet", () => {
    expect(a5InvoiceDate(sale.at)).toBe("21-Dec-2026 01:26PM");
  });
});
