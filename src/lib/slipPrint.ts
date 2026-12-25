"use client";

/** Slip printing, taken from the multishop app (src/printing/projectPrintUtils.js), which
 *  prints cleanly on the shop's XP-80C.
 *
 *  Each slip is written as a small page of its own in a new window, with its own styles,
 *  and prints as soon as it has loaded. Nothing from the app page reaches the printer.
 *  The window is opened at once, in the click, so a browser does not block it as a popup;
 *  the slip is written into it when it is ready (the voucher's QR code takes a moment).
 */

import type { ReceiptData } from "@/components/SaleReceipt";
import type { RepairVoucherData } from "@/components/RepairVoucher";
import type { RepairStatus } from "@/lib/repairStatus";
import { voucherText } from "@/lib/repairVoucherText";
import { receiptText, taxReceiptLabel } from "@/lib/saleReceiptText";
import { a5PrintCss, getDocumentPaper, usesA5Sheet } from "@/lib/documentPaper";
import { a5SaleReceiptHtml } from "@/lib/a5SaleReceipt";
import { cloudPrintActive, sendToCloudPrinter } from "@/lib/cloudPrintSend";
import { buildTextReceipt, buildTextRepair, repairSlipLanguage } from "@/lib/thermalReceipt";
import { htmlToSlipText } from "@/lib/thirdPartyPrint";
import { findSlipPreview } from "@/lib/slipSnapshot";
import { sendSlipToPhone, thirdPartyPrintActive } from "@/lib/thirdPartyPrintSend";
import { receiptLanguage } from "@/lib/slipLanguage";
import { purchaseWords } from "@/lib/slipCopy";
import { parseRepairCostItems } from "@/lib/repairCostItems";
import { formatMinor } from "@/lib/money";
import { shopZone } from "@/lib/dates";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function nl2br(value: unknown): string {
  return escapeHtml(value).replaceAll("\n", "<br/>");
}

const money = (value: number) => Math.round(value || 0).toLocaleString("en-US");

/** A long customer name gets a smaller face instead of running off the slip.
 *  Keep in step with the preview in RepairVoucher.tsx. */
function nameFontSize(name: string): number {
  return name.length > 56 ? 9 : name.length > 40 ? 10 : name.length > 28 ? 10.5 : 11;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: shopZone(), day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** A slip that is already HTML: the 80mm print window, or the shop's cloud / phone print app. */
export function printHtmlSlip(title: string, html: string): boolean {
  if (cloudPrintActive()) {
    void sendToCloudPrinter(title, html);
    return true;
  }
  if (thirdPartyPrintActive()) {
    void sendSlipToPhone(title, { html, text: htmlToSlipText(html) });
    return true;
  }
  const popup = openPrintWindow() ?? window.open("", "_blank", "width=430,height=760");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  return true;
}

/** Opens the print window. Call it straight from the click; a window opened later, after
 *  an await, is blocked as a popup. */
export function openPrintWindow(): Window | null {
  // Cloud and phone print apps have no browser print view to open.
  if (cloudPrintActive() || thirdPartyPrintActive()) return null;
  const popup = window.open("", "_blank", "width=430,height=760");
  if (popup) {
    popup.document.write('<!doctype html><html><body style="font-family:Arial;padding:30px;text-align:center">Preparing slip…</body></html>');
    popup.document.close();
  }
  return popup;
}

/** A cut sheet, such as an A5 invoice. It stays in this device's print window: the roll,
 *  RawBT and the counter printer are for slips, and a sheet would not fit them. */
function printSheetWindow(targetWindow: Window | null, html: string, title: string): boolean {
  const popup = targetWindow || window.open("", "_blank", "width=640,height=900");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.document.title = title;
  return true;
}

function printWindow(targetWindow: Window | null, html: string, title: string): boolean {
  if (cloudPrintActive()) {
    void sendToCloudPrinter(title, html);
    return true;
  }
  if (thirdPartyPrintActive()) {
    void sendSlipToPhone(title, { html, text: htmlToSlipText(html) });
    return true;
  }
  const popup = targetWindow || window.open("", "_blank", "width=430,height=760");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  return true;
}

const paper = () => "70mm";

/** Prints once the slip (and its logo and QR) has loaded. With closeAfter, the window
 *  closes itself once the print dialog is done, on a computer. A phone returns from print()
 *  before the slip has gone to the printer, so there it is left open for the user to close. */
function autoPrint(closeAfter = false): string {
  if (!closeAfter) return "<script>window.onload=()=>window.print();</script>";
  return "<script>window.onload=()=>{if(!matchMedia('(pointer: coarse)').matches)window.onafterprint=()=>setTimeout(()=>window.close(),300);window.print();};</script>";
}

function baseStyles(): string {
  const width = paper();
  return `
    /* Page is the full 80mm roll, no margins. The slip body is 70mm centred in it
       (68mm of content inside 1mm padding), so the M810/Aprinter head never clips
       the shop name at either side. */
    @page{size:80mm auto;margin:0}
    *{box-sizing:border-box}
    body{width:${width};max-width:100%;margin:0 auto;padding:1mm 1mm;font-family:Arial,'Pyidaungsu','Myanmar Text',sans-serif;color:#111;font-size:11px;background:#fff;overflow-wrap:anywhere}
    .slip-logo{display:block;max-width:60mm;height:18mm;object-fit:contain;margin:0 auto 4px auto}
    /* A thermal head prints black or nothing, so a coloured logo loses every shade lighter
       than mid-grey. A see-through PNG logo prints solid black; a JPEG in strong greys. */
    @media print{.slip-logo{filter:grayscale(1) contrast(1.8)}.slip-logo[src^="data:image/png"]{filter:grayscale(1) brightness(0)}}
    h1,h2,p{text-align:center;margin:2px 0;overflow-wrap:anywhere;word-break:break-word}h1{font-size:17px;line-height:1.25}h2{font-size:14px}.muted{color:#555}.left{text-align:left}.right{text-align:right}.center{text-align:center}
    .meta{margin:6px 0;padding:4px 0;border-top:1px dashed #777;border-bottom:1px dashed #777}.meta div,.summary div{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:1.5px 0}.meta span,.summary span{color:#444;flex:0 1 auto;min-width:0}
    /* Flex items refuse to shrink below their content by default (min-width:auto),
       so a long unspaced Burmese name pushed past the 70mm slip and the head
       clipped its end. Values may shrink and wrap; the customer name gets the
       full 68mm content width on its own line under its label. */
    .meta b,.summary b{flex:1 1 auto;min-width:0;text-align:right;overflow-wrap:anywhere;word-break:break-word;line-height:1.35}
    .meta div.name-row,.summary div.name-row{flex-direction:column;gap:0}.meta div.name-row b,.summary div.name-row b{width:100%;text-align:left}
    /* Fixed layout + anywhere-wrap (body): a long run with no spaces, like an email in the
       repair problem, wraps instead of pushing the slip past the paper. */
    table{width:100%;table-layout:fixed;border-collapse:collapse;margin-top:4px}table:not(.items) th{width:34%}th,td{padding:3px 2px;border-bottom:1px dashed #999;vertical-align:top}th{text-align:left;font-size:10px}td small{display:block;color:#555;margin-top:2px}
    /* Fixed columns: a long item name wraps instead of pushing the table past the paper.
       The quantity heading is one word (အရေအတွက်). At 9% of an 80mm roll, with breaks
       allowed anywhere, that word stacks one letter under the next. It stays on one line,
       and the price columns stay one line too. */
    table.items{table-layout:fixed}table.items td,table.items th{overflow-wrap:anywhere;word-break:break-word}
    table.items .c-qty{width:18mm;white-space:nowrap;overflow-wrap:normal;word-break:normal}
    table.items .c-price,table.items .c-total{width:23%;white-space:nowrap;overflow-wrap:normal;word-break:normal}
    .summary{margin-top:6px}.grand{font-size:15px;font-weight:bold;border-top:2px solid #111;margin-top:3px;padding-top:4px!important}.void{margin:9px 0;padding:6px;border:2px solid #b91c1c;color:#b91c1c;font-weight:bold;text-align:center;letter-spacing:2px}
    .voucher-no{margin:6px 0 2px;padding:5px 0 3px;border-top:1px dashed #777;text-align:center}.voucher-no span{display:block;font-size:10px;color:#444}.voucher-no b{display:block;font-size:26px;letter-spacing:1px;line-height:1.1}
    .summary .paid{display:inline-block;margin-left:6px;padding:0 5px;border:1.5px solid #111;border-radius:3px;color:#111;font-size:11px;font-weight:bold;vertical-align:middle}
    .footer{margin-top:8px;padding-top:5px;border-top:1px dashed #777;text-align:center;white-space:normal}.footer-tag{display:block;margin-top:8px;font-weight:900}.warranty{margin-top:9px;font-size:9px;color:#444;text-align:center}.qr-link{word-break:break-all;font-size:9px;color:#333}
    .terms{margin:4px 0 0 0;padding-left:14px;text-align:left;font-size:9.5px;line-height:1.3}.qr{display:block;width:28mm;height:28mm;margin:5px auto 1px auto}
    .sign{display:flex;justify-content:space-between;margin-top:18px}.sign div{border-top:1px solid #111;padding:2px 6px;text-align:center}
    @media print{body{padding:1mm 1mm}.no-print{display:none!important}}
  `;
}

function brandBlock(shop: { name: string; logo?: string; phone?: string; address?: string; subtitle?: string }, title: string): string {
  const logo = shop.logo ? `<img class="slip-logo" src="${escapeHtml(shop.logo)}" alt="Logo"/>` : "";
  const contacts = [shop.phone, shop.address].filter(Boolean).map(escapeHtml).join(" · ");
  const name = shop.name || "Mahar Shwe Mobile";
  const nameSize = name.length > 34 ? 13 : name.length > 24 ? 15 : 17;
  return `${logo}<h1 style="font-size:${nameSize}px">${escapeHtml(name)}</h1><p>${escapeHtml(title)}</p>${shop.subtitle ? `<p class="muted">${escapeHtml(shop.subtitle)}</p>` : ""}${contacts ? `<p class="muted">${contacts}</p>` : ""}`;
}

/** The sale receipt, as the multishop app prints it.
 *  `paper` forces the roll or an A5 sheet. Left out, it follows Invoice paper in Settings.
 *  The Settings test print passes the chosen paper, so an A5 sheet can be tried as a sheet. */
export function printSaleReceipt(sale: ReceiptData, targetWindow: Window | null = null, paper = getDocumentPaper()): boolean {
  const a5 = usesA5Sheet(paper);
  if (!a5 && !cloudPrintActive() && thirdPartyPrintActive()) {
    const preview = findSlipPreview("sale");
    if (preview) {
      // The picture is the preview the shop is looking at, not a separate text slip.
      void sendSlipToPhone(sale.txnNo, { node: preview, text: buildTextReceipt(sale) });
      return true;
    }
  }
  const t = receiptText(receiptLanguage(sale.currency));
  if (a5) {
    // The sheet invoice form, from the same builder as the on-screen preview.
    const sheet = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(sale.txnNo)}</title><style>${a5PrintCss()}</style></head><body>
    ${a5SaleReceiptHtml(sale, t)}
    ${autoPrint()}</body></html>`;
    return printSheetWindow(targetWindow, sheet, sale.txnNo);
  }
  const cur = escapeHtml(sale.currency ?? "MMK");
  const foc = escapeHtml(t.foc);
  const items = sale.lines.map((item) => {
    const meta = [
      item.warranty ? `${item.warrantyUntil ? "✔ " : ""}${item.warranty}${item.warrantyUntil ? ` (${t.until} ${new Date(item.warrantyUntil).toLocaleDateString("en-GB", { timeZone: shopZone(), day: "numeric", month: "short", year: "numeric" })})` : ""}` : "",
      item.imeis?.length ? `IMEI: ${item.imeis.join(", ")}` : "",
      item.note ? `${t.note}: ${item.note}` : "",
    ].filter(Boolean).join(" · ");
    return `
    <tr>
      <td>${escapeHtml(item.name)}${meta ? `<small>${escapeHtml(meta)}</small>` : ""}</td>
      <td class="center c-qty">${Number(item.quantity || 0)}</td>
      <td class="right c-price">${item.unitPrice === 0 ? foc : money(item.unitPrice)}</td>
      <td class="right c-total">${item.unitPrice === 0 ? foc : money(item.unitPrice * item.quantity)}</td>
    </tr>`;
  }).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(sale.txnNo)}</title><style>${baseStyles()}</style></head><body>
    ${brandBlock({ name: sale.shopName, logo: sale.shopLogo, phone: sale.shopPhone, address: sale.shopAddress }, t.title)}
    <div class="meta"><div><span>${escapeHtml(t.invoice)}</span><b>${escapeHtml(sale.txnNo)}</b></div><div><span>${escapeHtml(t.date)}</span><b>${escapeHtml(when(sale.at))}</b></div>${sale.cashierName ? `<div><span>${escapeHtml(t.cashier)}</span><b>${escapeHtml(sale.cashierName)}</b></div>` : ""}</div>
    <table class="items"><thead><tr><th>${escapeHtml(t.item)}</th><th class="center c-qty">${escapeHtml(t.qty)}</th><th class="right c-price">${escapeHtml(t.price)}</th><th class="right c-total">${escapeHtml(t.amount)}</th></tr></thead><tbody>${items}</tbody></table>
    <div class="summary"><div><span>${escapeHtml(t.subtotal)}</span><b>${money(sale.subtotal)}</b></div>${sale.discount > 0 ? `<div><span>${escapeHtml(t.discount)}</span><b>${money(sale.discount)}</b></div>` : ""}${(sale.taxAmount ?? 0) > 0 ? `<div><span>${escapeHtml(taxReceiptLabel(sale.taxName, sale.taxRate, sale.taxMode))}</span><b>${money(sale.taxAmount!)}</b></div>` : ""}<div class="grand"><span>${escapeHtml(t.total)}</span><b>${money(sale.total)} ${cur}</b></div>${sale.paid !== sale.total || sale.change > 0 ? `<div><span>${escapeHtml(t.paid)}</span><b>${money(sale.paid)}</b></div>` : ""}${sale.change > 0 ? `<div><span>${escapeHtml(t.change)}</span><b>${money(sale.change)}</b></div>` : ""}${sale.credit > 0 ? `<div><span>${escapeHtml(t.owing)}</span><b>${money(sale.credit)}</b></div>` : ""}<div class="name-row"><span>${escapeHtml(t.customer)}</span><b style="font-size:${nameFontSize(sale.customerName || t.walkIn)}px">${escapeHtml(sale.customerName || t.walkIn)}</b></div></div>
    <div class="footer">${escapeHtml(t.thanks)}</div>
    ${autoPrint()}</body></html>`;
  if (!cloudPrintActive() && thirdPartyPrintActive()) {
    void sendSlipToPhone(sale.txnNo, { html, text: buildTextReceipt(sale) });
    return true;
  }
  return printWindow(targetWindow, html, sale.txnNo);
}

/** A purchase as the shop's slip printer prints it, on the 80mm roll: the same
 *  page as the sale receipt, with what was bought, its cost, the supplier and how it was paid. */
export interface PurchaseSlipData {
  txnNo: string; createdAt: string; status: string; paymentStatus: string;
  /** paid: in all; paidSince: of it, paid to the supplier after the purchase. */
  subtotal: number; discount: number; total: number; paid: number; paidSince?: number;
  reference?: string | null; notes?: string | null;
  lines: { name: string; quantity: number; unitCost: number; lineTotal: number; imeis: string[] }[];
  shopName: string; shopPhone?: string | null; shopAddress?: string | null;
  /** The shop's main currency, printed after the total. MMK when not given. */
  currency?: string;
  supplierName: string | null; supplierPhone: string | null; walletName: string | null; createdByName: string | null;
}

export function printPurchaseVoucher(p: PurchaseSlipData, targetWindow: Window | null = null): boolean {
  const t = purchaseWords(receiptLanguage(p.currency));
  const cancelled = p.status === "CANCELLED";
  const owed = cancelled ? 0 : Math.max(0, p.total - p.paid);
  const items = p.lines.map((l) => `
    <tr>
      <td>${escapeHtml(l.name)}${l.imeis.length ? `<small>IMEI: ${escapeHtml(l.imeis.join(", "))}</small>` : ""}</td>
      <td class="center c-qty">${l.quantity}</td>
      <td class="right c-price">${l.unitCost === 0 ? t.foc : money(l.unitCost)}</td>
      <td class="right c-total">${money(l.lineTotal)}</td>
    </tr>`).join("");
  const state = cancelled ? t.cancelled : owed <= 0 ? t.paid : p.paid > 0 ? t.partPaid : t.credit;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(p.txnNo)}</title><style>${baseStyles()}</style></head><body>
    ${brandBlock({ name: p.shopName, phone: p.shopPhone ?? undefined, address: p.shopAddress ?? undefined }, t.title)}
    ${cancelled ? `<div class="void">${escapeHtml(t.cancelled.toUpperCase())}</div>` : ""}
    <div class="meta"><div><span>${escapeHtml(t.voucher)}</span><b>${escapeHtml(p.txnNo)}</b></div><div><span>${escapeHtml(t.date)}</span><b>${escapeHtml(when(p.createdAt))}</b></div><div class="name-row"><span>${escapeHtml(t.supplier)}</span><b style="font-size:${nameFontSize(p.supplierName ?? "")}px">${escapeHtml(p.supplierName ?? "—")}${p.supplierPhone ? ` · ${escapeHtml(p.supplierPhone)}` : ""}</b></div>${p.reference ? `<div><span>${escapeHtml(t.reference)}</span><b>${escapeHtml(p.reference)}</b></div>` : ""}${p.createdByName ? `<div><span>${escapeHtml(t.recordedBy)}</span><b>${escapeHtml(p.createdByName)}</b></div>` : ""}</div>
    <table class="items"><thead><tr><th>${escapeHtml(t.item)}</th><th class="center c-qty">${escapeHtml(t.qty)}</th><th class="right c-price">${escapeHtml(t.cost)}</th><th class="right c-total">${escapeHtml(t.amount)}</th></tr></thead><tbody>${items}</tbody></table>
    <div class="summary">${p.discount > 0 ? `<div><span>${escapeHtml(t.subtotal)}</span><b>${money(p.subtotal)}</b></div><div><span>${escapeHtml(t.discount)}</span><b>-${money(p.discount)}</b></div>` : ""}<div class="grand"><span>${escapeHtml(t.total)}</span><b>${money(p.total)} ${escapeHtml(p.currency ?? "MMK")}</b></div><div><span>${escapeHtml(t.paidAt)}${p.walletName ? ` (${escapeHtml(p.walletName)})` : ""}</span><b>${money(p.paid - (p.paidSince ?? 0))}</b></div>${p.paidSince ? `<div><span>${escapeHtml(t.paidSince)}</span><b>${money(p.paidSince)}</b></div>` : ""}${owed > 0 ? `<div><span>${escapeHtml(t.stillOwed)}</span><b>${money(owed)}</b></div>` : ""}<div><span>${escapeHtml(t.status)}</span><b>${escapeHtml(state)}</b></div></div>
    ${p.notes ? `<p class="muted left">${nl2br(p.notes)}</p>` : ""}
    <div class="sign"><div>${escapeHtml(t.receivedBy)}</div><div>${escapeHtml(t.supplier)}</div></div>
    ${autoPrint(true)}</body></html>`;
  return printWindow(targetWindow, html, p.txnNo);
}

/** The repair voucher, as the multishop app prints it, with this app's QR to the customer's
 *  status page, its "paid" stamp and the shop's own terms from Settings. */
export async function printRepairVoucher(repair: RepairVoucherData & { costItems?: unknown }, targetWindow: Window | null = null): Promise<boolean> {
  if (!cloudPrintActive() && thirdPartyPrintActive()) {
    const preview = findSlipPreview("repair");
    if (preview) {
      return sendSlipToPhone(repair.jobNo, { node: preview, text: buildTextRepair(repair) });
    }
  }
  const cloud = cloudPrintActive();
  const popup = targetWindow ?? openPrintWindow();
  if (!popup && !cloud) return false;
  let qr = "";
  if (repair.trackUrl) {
    try {
      const QRCode = (await import("qrcode")).default;
      qr = await QRCode.toDataURL(repair.trackUrl, { margin: 1, width: 240, errorCorrectionLevel: "M" });
    } catch {
      qr = "";
    }
  }
  // A delivered job prints as the customer's receipt: no drop-off warnings, QR or signatures.
  const receipt = repair.status === "DELIVERED";
  if (receipt) qr = "";
  // The same language as the app, and the same words as the on-screen voucher.
  const t = voucherText(repairSlipLanguage(repair));
  const cur = escapeHtml(repair.currency ?? "MMK");
  const terms = repair.terms ?? t.terms;
  const qrCaption = repair.qrCaption ?? t.qrCaption;
  const device = [repair.deviceBrand, repair.deviceModel].filter(Boolean).join(" ") || "-";
  const charged = repair.finalCost > 0 ? repair.finalCost : repair.estimatedCost;
  const balance = Math.max(0, charged - repair.paidAmount);
  const settled = repair.finalCost > 0 && balance === 0;
  const collectedSub = [t.collectedSub, repair.deliveredAt ? when(repair.deliveredAt) : ""].filter(Boolean).join(" · ");
  // Stored cost-item amounts are minor units; do not round them as whole MMK amounts.
  const costItems = parseRepairCostItems(repair.costItems);
  const costLines = costItems.map((item) => `<div><span>${escapeHtml(item.name)}</span><b>${formatMinor(item.amount)} ${cur}</b></div>`).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(repair.jobNo)}</title><style>${baseStyles()}</style></head><body>
    ${brandBlock({ name: repair.shopName, logo: repair.shopLogo, phone: repair.shopPhone, address: repair.shopAddress, subtitle: repair.tagline }, receipt ? t.receiptTitle : t.voucherTitle)}
    ${receipt ? `<div style="margin:6px auto 4px;width:fit-content;border:2px solid #000;border-radius:4px;padding:3px 10px;text-align:center"><div style="font-size:17px;font-weight:700">${escapeHtml(t.collected)}</div>${collectedSub ? `<div style="font-size:10px;font-weight:700">${escapeHtml(collectedSub)}</div>` : ""}</div>` : ""}
    <div class="voucher-no"><span>${escapeHtml(t.voucherNo)}</span><b>${escapeHtml(repair.jobNo)}</b></div>
    <div class="meta" style="margin-top:2px"><div><span>${escapeHtml(t.receivedDate)}</span><b>${escapeHtml(when(repair.at))}</b></div>${receipt && repair.deliveredAt ? `<div><span>${escapeHtml(t.deliveredDate)}</span><b>${escapeHtml(when(repair.deliveredAt))}</b></div>` : ""}<div class="name-row"><span>${escapeHtml(t.name)}</span><b style="font-size:${nameFontSize(repair.customerName || "-")}px">${escapeHtml(repair.customerName || "-")}</b></div>${repair.customerPhone ? `<div><span>${escapeHtml(t.phone)}</span><b>${escapeHtml(repair.customerPhone)}</b></div>` : ""}</div>
    <table><tbody><tr><th>${escapeHtml(t.device)}</th><td>${escapeHtml(device)}</td></tr>${repair.imei ? `<tr><th>${escapeHtml(t.imei)}</th><td>${escapeHtml(repair.imei)}</td></tr>` : ""}<tr><th>${escapeHtml(t.problem)}</th><td>${escapeHtml(repair.problem || "-")}</td></tr>${repair.accessories ? `<tr><th>${escapeHtml(t.accessories)}</th><td>${escapeHtml(repair.accessories)}</td></tr>` : ""}<tr><th>${escapeHtml(t.status)}</th><td>${escapeHtml(t.statuses[repair.status as RepairStatus] ?? repair.status)}</td></tr></tbody></table>
    ${costLines ? `<div class="summary">${costLines}</div>` : ""}
    <div class="summary"><div><span>${escapeHtml(repair.finalCost > 0 ? t.charge : t.estimated)}</span><b>${charged > 0 ? `${money(charged)} ${cur}` : escapeHtml(t.toConfirm)}</b></div><div><span>${escapeHtml(repair.finalCost > 0 ? t.paid : t.deposit)}</span><b>${money(repair.paidAmount)} ${cur}</b></div>${charged > 0 ? `<div class="grand"><span>${escapeHtml(t.balance)}</span><b>${money(balance)} ${cur}${settled ? `<span class="paid">${escapeHtml(t.settled)}</span>` : ""}</b></div>` : ""}</div>
    ${qr ? `<img class="qr" src="${qr}" alt="QR"/>${qrCaption ? `<p class="qr-link">${escapeHtml(qrCaption)}</p>` : ""}` : ""}
    <div class="footer">${receipt ? escapeHtml(t.thanks) : terms.length > 0 ? `<b>${escapeHtml(t.notice)}</b><ul class="terms">${terms.map((line) => `<li>${nl2br(line)}</li>`).join("")}</ul>` : escapeHtml(t.keep)}</div>
    ${receipt ? "" : `<div class="sign"><div>${repair.receivedByName ? `<b>${escapeHtml(repair.receivedByName)}</b><br/>` : ""}${escapeHtml(t.receiver)}</div><div>${escapeHtml(t.collector)}</div></div>`}
    ${autoPrint(true)}</body></html>`;
  return printWindow(popup, html, repair.jobNo);
}
