/** The A5 sale invoice, laid out as the sheet shops already hand to customers:
 *  centred shop header, voucher number, Name/Address on the left with the date and
 *  Cashier on the right, a bordered No / Particular / Quantity / Price / Amount
 *  table, Total / Paid / Balance at the lower right and SIGNATURE at the lower left.
 *
 *  One builder for the on-screen preview and the print window, so what is shown
 *  is what prints. The matching styles are a5InvoiceCss() in documentPaper.ts. */

import type { ReceiptData } from "@/components/SaleReceipt";
import { taxReceiptLabel, type ReceiptText } from "@/lib/saleReceiptText";
import { shopZone } from "@/lib/dates";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const money = (value: number) => Math.round(value || 0).toLocaleString("en-US");

/** "21-Dec-2026 01:26PM", as on the sheet invoice, in the shop's time zone. */
export function a5InvoiceDate(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: shopZone(), day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}-${get("month")}-${get("year")} ${get("hour")}:${get("minute")}${get("dayPeriod").toUpperCase()}`;
}

export function a5SaleReceiptHtml(sale: ReceiptData, t: ReceiptText): string {
  const cur = (sale.currency ?? "MMK").toUpperCase();
  const foc = escapeHtml(t.foc);
  const shopName = sale.shopName || "Mahar Shwe Mobile";
  const nameClass = shopName.length > 34 ? " a5-shop-long" : shopName.length > 24 ? " a5-shop-medium" : "";
  const subtitle = sale.shopSubtitle || t.title;
  const balance = sale.credit > 0 ? sale.credit : Math.max(0, sale.total - sale.paid);

  const items = sale.lines.map((item, index) => {
    const meta = [
      item.warranty ? `${item.warrantyUntil ? "✔ " : ""}${item.warranty}${item.warrantyUntil ? ` (${t.until} ${new Date(item.warrantyUntil).toLocaleDateString("en-GB", { timeZone: shopZone(), day: "numeric", month: "short", year: "numeric" })})` : ""}` : "",
      item.imeis?.length ? `IMEI: ${item.imeis.join(", ")}` : "",
      item.note ? `${t.note}: ${item.note}` : "",
    ].filter(Boolean).join(" · ");
    return `<tr>
      <td class="a5-c-no">${index + 1}</td>
      <td class="a5-c-particular">${escapeHtml(item.name)}${meta ? `<small>${escapeHtml(meta)}</small>` : ""}</td>
      <td class="a5-c-qty">${Number(item.quantity || 0)}</td>
      <td class="a5-c-price">${item.unitPrice === 0 ? foc : money(item.unitPrice)}</td>
      <td class="a5-c-amount">${item.unitPrice === 0 ? foc : money(item.unitPrice * item.quantity)}</td>
    </tr>`;
  }).join("");

  const totalRow = (label: string, value: string, strong = false) =>
    `<div class="a5-total-row${strong ? " a5-total-strong" : ""}"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;

  return `<div class="a5-sheet" data-slip-preview="sale" data-no-i18n><div class="a5-invoice">
    <div class="a5-header">
      ${sale.shopLogo ? `<img class="a5-logo" src="${escapeHtml(sale.shopLogo)}" alt=""/>` : ""}
      <h1 class="a5-shop${nameClass}">${escapeHtml(shopName)}</h1>
      ${subtitle ? `<p class="a5-subtitle">${escapeHtml(subtitle)}</p>` : ""}
      ${sale.shopAddress ? `<p class="a5-contact">${escapeHtml(sale.shopAddress)}</p>` : ""}
      ${sale.shopPhone ? `<p class="a5-contact">${escapeHtml(sale.shopPhone)}</p>` : ""}
    </div>
    <div class="a5-voucher">${escapeHtml(sale.txnNo)}</div>
    <div class="a5-meta">
      <div class="a5-meta-left">
        <div class="a5-meta-row"><span>Name</span><span>:</span><b>${escapeHtml(sale.customerName || t.walkIn)}</b></div>
        <div class="a5-meta-row"><span>Address</span><span>:</span><b>${escapeHtml(sale.customerAddress ?? "")}</b></div>
      </div>
      <div class="a5-meta-right">
        <div class="a5-meta-line">${escapeHtml(a5InvoiceDate(sale.at))}</div>
        <div class="a5-meta-line">Cashier&nbsp;&nbsp;:${sale.cashierName ? ` ${escapeHtml(sale.cashierName)}` : ""}</div>
      </div>
    </div>
    <table class="a5-items">
      <colgroup><col class="a5-col-no"/><col class="a5-col-particular"/><col class="a5-col-qty"/><col class="a5-col-price"/><col class="a5-col-amount"/></colgroup>
      <thead><tr><th>No</th><th>Particular</th><th>Quantity</th><th>Price</th><th>Amount</th></tr></thead>
      <tbody>${items}</tbody>
    </table>
    <div class="a5-foot">
      <div class="a5-signature">SIGNATURE&nbsp;&nbsp;:&nbsp;<span class="a5-sign-line"></span></div>
      <div class="a5-totals">
        ${sale.discount > 0 || (sale.taxAmount ?? 0) > 0 ? totalRow(t.subtotal, money(sale.subtotal)) : ""}
        ${sale.discount > 0 ? totalRow(t.discount, `-${money(sale.discount)}`) : ""}
        ${(sale.taxAmount ?? 0) > 0 ? totalRow(taxReceiptLabel(sale.taxName, sale.taxRate, sale.taxMode), money(sale.taxAmount!)) : ""}
        ${totalRow("Total", cur === "MMK" ? money(sale.total) : `${money(sale.total)} ${cur}`, true)}
        ${totalRow("Paid", money(sale.paid))}
        ${sale.change > 0 ? totalRow(t.change, money(sale.change)) : ""}
        ${totalRow("Balance", money(balance))}
      </div>
    </div>
  </div></div>`;
}
