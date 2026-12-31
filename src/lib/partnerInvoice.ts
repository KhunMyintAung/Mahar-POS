/** The partner-shop invoice sheet: the neat A4 form a shop sends a partner for
 *  repairs already collected but not yet settled (and the same sheet, marked
 *  paid, for a settlement receipt). One builder for the on-screen preview and
 *  the print window, so what is shown is what prints or saves as PDF.
 *
 *  Layout follows the sheet Mahar approved: shop logo and INVOICE title, the
 *  partner and invoice details in two cream cards, a dark-green table head
 *  (No / date / voucher / owner / Phone Model / repair / amount), zebra rows,
 *  a note box beside the count and the dark-green total, and a shop footer bar.
 *  Sizes are container units, so the phone preview keeps print proportions. */

import { businessDateOf } from "./dates";
import { fmtMoneyPlain } from "./format";

export type PartnerInvoiceLine = {
  no: string;
  /** Intake date of the job, as on the sheet. */
  receivedAt: string;
  deliveredAt?: string;
  owner?: string;
  model: string;
  repair?: string;
  /** Minor units, as a string. */
  amount: string;
};

export type PartnerInvoiceShop = {
  name: string;
  logoUrl?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
};

export type PartnerInvoiceData = {
  invoiceNo: string;
  issuedAt: string;
  partner: string;
  status: "unpaid" | "paid";
  currency: string;
  lines: PartnerInvoiceLine[];
  shop: PartnerInvoiceShop;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/** "INV-THELIGHT-20261231" — partner and issue day. No stored sequence exists
 *  for an invoice drawn from the unpaid list, so none is invented. */
export function partnerInvoiceNo(partner: string, issuedAt: string): string {
  const slug = partner.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]+/g, "") || "PARTNER";
  return `INV-${slug}-${businessDateOf(new Date(issuedAt)).replaceAll("-", "")}`;
}

export function partnerInvoiceTotal(lines: PartnerInvoiceLine[]): bigint {
  return lines.reduce((sum, line) => sum + BigInt(line.amount), 0n);
}

/** Oldest to newest intake day covered, as business dates (YYYY-MM-DD). */
export function partnerInvoicePeriod(lines: PartnerInvoiceLine[]): { from: string; to: string } | null {
  if (!lines.length) return null;
  const days = lines.map((line) => businessDateOf(new Date(line.receivedAt))).sort();
  return { from: days[0], to: days[days.length - 1] };
}

const MYANMAR_DIGITS = "၀၁၂၃၄၅၆၇၈၉";
const myanmarNumber = (value: string | number) =>
  String(value).replace(/\d/g, (digit) => MYANMAR_DIGITS[Number(digit)]);
const MYANMAR_MONTHS = [
  "ဇန်နဝါရီ", "ဖေဖော်ဝါရီ", "မတ်", "ဧပြီ", "မေ", "ဇွန်",
  "ဇူလိုင်", "ဩဂုတ်", "စက်တင်ဘာ", "အောက်တိုဘာ", "နိုဝင်ဘာ", "ဒီဇင်ဘာ",
];

/** "၃၁ ဒီဇင်ဘာ ၂၀၂၆", as on the sheet. */
export function partnerInvoiceDate(iso: string): string {
  const [year, month, day] = businessDateOf(new Date(iso)).split("-").map(Number);
  return `${myanmarNumber(day)} ${MYANMAR_MONTHS[month - 1]} ${myanmarNumber(year)}`;
}

/** "09/12/2026", as in the table and the period. */
export function partnerInvoiceDay(iso: string): string {
  const [year, month, day] = businessDateOf(new Date(iso)).split("-");
  return `${day}/${month}/${year}`;
}

const businessDay = (ymd: string) => {
  const [year, month, day] = ymd.split("-");
  return `${day}/${month}/${year}`;
};

export function partnerInvoiceCss(): string {
  return `
    .pi-sheet{container-type:inline-size;width:100%;max-width:190mm;margin:0 auto;background:#fff;color:#14201a}
    .pi-invoice{font-family:Arial,'Pyidaungsu','Myanmar Text',sans-serif;font-size:2.15cqw;line-height:1.45;background:#fff;overflow-wrap:anywhere}
    .pi-topbar{height:1.1cqw;background:#073f2e;border-top:.55cqw solid #f7941d}
    .pi-body{padding:4.5cqw 5cqw 4cqw}
    .pi-head{display:flex;justify-content:space-between;align-items:flex-start;gap:6cqw}
    .pi-logo{display:block;max-width:42cqw;max-height:13cqw;object-fit:contain;object-position:left center}
    .pi-shopname{font-size:5cqw;font-weight:800;line-height:1.2;color:#0a5c3f}
    .pi-title{text-align:right}
    .pi-title-my{font-size:4.2cqw;font-weight:800;line-height:1.25;color:#073f2e}
    .pi-title-en{font-size:2.2cqw;font-weight:700;letter-spacing:.45cqw;color:#0a7a4b}
    .pi-status{display:inline-block;margin-top:1.2cqw;padding:.45cqw 2.2cqw;border:.28cqw solid #f7941d;border-radius:99px;font-size:2cqw;font-weight:700;color:#b45f06;background:#fff8ee}
    .pi-status-paid{border-color:#0a7a4b;color:#0a5c3f;background:#eef7f1}
    .pi-rule{border:0;border-top:.45cqw solid #073f2e;margin:3.2cqw 0}
    .pi-meta{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:3cqw}
    .pi-card{background:#f7f5ee;border-radius:2.2cqw;padding:2.6cqw 3.2cqw}
    .pi-card-label{font-size:2cqw;color:#0a7a4b}
    .pi-partner{font-size:3.4cqw;font-weight:800;line-height:1.3;color:#073f2e}
    .pi-card-sub{color:#3d4a43}
    .pi-meta-row{display:grid;grid-template-columns:16cqw minmax(0,1fr);column-gap:2cqw;padding:.35cqw 0}
    .pi-meta-row span{color:#5a6a61}
    .pi-meta-row b{text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
    .pi-table{width:100%;table-layout:fixed;border-collapse:collapse;margin-top:3.4cqw}
    .pi-table th{background:#073f2e;color:#fff;text-align:left;font-weight:700;padding:1.5cqw 1.4cqw}
    .pi-table td{padding:1.35cqw 1.4cqw;vertical-align:top;border-bottom:.18cqw solid #e7e2d4}
    .pi-table tbody tr:nth-child(even) td{background:#faf8f2}
    .pi-c-no{width:6%}.pi-c-date{width:13%}.pi-c-voucher{width:13%}.pi-c-owner{width:18%}
    .pi-c-model{width:22%}.pi-c-repair{width:16%}.pi-c-amount{width:12%}
    .pi-num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    .pi-table th.pi-num{text-align:right}
    .pi-foot{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:4cqw;margin-top:3.6cqw;align-items:start}
    .pi-note{border-left:.8cqw solid #f7941d;background:#fdfaf3;border-radius:1.6cqw;padding:2.4cqw 3cqw}
    .pi-note b{display:block;color:#0a7a4b;margin-bottom:.6cqw}
    .pi-count{display:flex;justify-content:space-between;padding:1cqw .4cqw;color:#3d4a43}
    .pi-count b{font-variant-numeric:tabular-nums;color:#14201a}
    .pi-total{display:flex;justify-content:space-between;align-items:center;gap:3cqw;background:#073f2e;color:#fff;border-radius:1.8cqw;padding:2.4cqw 3.2cqw}
    .pi-total-label{font-size:2.6cqw;font-weight:700}
    .pi-total-amount{font-size:3.6cqw;font-weight:800;color:#ffd21f;white-space:nowrap;font-variant-numeric:tabular-nums}
    .pi-total-amount small{font-size:2.2cqw;font-weight:700}
    .pi-footer{background:#073f2e;color:#fff;text-align:center;padding:1.8cqw 4cqw;font-size:2cqw}
    .pi-table tr,.pi-meta,.pi-foot{break-inside:avoid;page-break-inside:avoid}
    .pi-table thead{display:table-header-group}
  `;
}

/** A4 sheet with 10mm margins, leaving the 190mm the form is drawn at. */
export function partnerInvoicePrintCss(): string {
  return `
    @page{size:A4;margin:10mm}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff}
    .pi-sheet{width:190mm;max-width:none}
    ${partnerInvoiceCss()}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  `;
}

export function partnerInvoiceHtml(data: PartnerInvoiceData): string {
  const lines = [...data.lines].sort((a, b) =>
    a.receivedAt.localeCompare(b.receivedAt) || a.no.localeCompare(b.no));
  const period = partnerInvoicePeriod(lines);
  const total = partnerInvoiceTotal(lines);
  const paid = data.status === "paid";
  const currencyLabel = data.currency.toUpperCase() === "MMK" ? "ကျပ်" : data.currency.toUpperCase();
  const amount = (minor: string | bigint) => fmtMoneyPlain(minor);
  const periodText = period
    ? period.from === period.to
      ? businessDay(period.from)
      : `${businessDay(period.from)} – ${businessDay(period.to)}`
    : "—";
  const note = period
    ? paid
      ? `${periodText} အတွင်း ပြင်ပြီး ယူပြီးပြီး ငွေရှင်းပြီးသော စာရင်း ${myanmarNumber(lines.length)} ခု ဖြစ်သည်။`
      : `${periodText} အတွင်း ပြင်ပြီး ယူပြီးပြီး ငွေမရှင်းရသေးသော စာရင်း ${myanmarNumber(lines.length)} ခု ဖြစ်သည်။`
    : "";
  const footer = [data.shop.name, data.shop.phone, data.shop.city || data.shop.address]
    .filter(Boolean).map(escapeHtml).join(" · ");

  const rows = lines.map((line, index) => `<tr>
      <td>${index + 1}</td>
      <td class="pi-num" style="text-align:left">${partnerInvoiceDay(line.receivedAt)}</td>
      <td>${escapeHtml(line.no)}</td>
      <td>${escapeHtml(line.owner || "—")}</td>
      <td>${escapeHtml(line.model)}</td>
      <td>${escapeHtml(line.repair || "—")}</td>
      <td class="pi-num">${amount(line.amount)}</td>
    </tr>`).join("");

  return `<div class="pi-sheet" data-no-i18n><div class="pi-invoice">
    <div class="pi-topbar"></div>
    <div class="pi-body">
      <div class="pi-head">
        <div>${data.shop.logoUrl
          ? `<img class="pi-logo" src="${escapeHtml(data.shop.logoUrl)}" alt=""/>`
          : `<div class="pi-shopname">${escapeHtml(data.shop.name)}</div>`}</div>
        <div class="pi-title">
          <div class="pi-title-my">ငွေတောင်းခံလွှာ</div>
          <div class="pi-title-en">INVOICE</div>
          <span class="pi-status${paid ? " pi-status-paid" : ""}">${paid ? "ငွေရှင်းပြီး" : "ငွေမရှင်းရသေး"}</span>
        </div>
      </div>
      <hr class="pi-rule"/>
      <div class="pi-meta">
        <div class="pi-card">
          <div class="pi-card-label">တောင်းခံသူ</div>
          <div class="pi-partner">${escapeHtml(data.partner)} ဆိုင်</div>
          <div class="pi-card-sub">ပြင်ပြီး ယူပြီး စာရင်း</div>
        </div>
        <div class="pi-card">
          <div class="pi-meta-row"><span>Invoice No.</span><b>${escapeHtml(data.invoiceNo)}</b></div>
          <div class="pi-meta-row"><span>ရက်စွဲ</span><b>${partnerInvoiceDate(data.issuedAt)}</b></div>
          <div class="pi-meta-row"><span>ကာလ</span><b>${periodText}</b></div>
          <div class="pi-meta-row"><span>မှ</span><b>${escapeHtml(data.shop.name)}</b></div>
        </div>
      </div>
      <table class="pi-table">
        <colgroup><col class="pi-c-no"/><col class="pi-c-date"/><col class="pi-c-voucher"/><col class="pi-c-owner"/><col class="pi-c-model"/><col class="pi-c-repair"/><col class="pi-c-amount"/></colgroup>
        <thead><tr>
          <th>စဉ်</th><th>ရက်စွဲ</th><th>ဘောင်ချာ</th><th>ပိုင်ရှင်အမည်</th>
          <th>Phone Model</th><th>ပြင်ဆင်မှုအပိုင်း</th><th class="pi-num">ငွေပမာဏ (${escapeHtml(currencyLabel)})</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="pi-foot">
        <div class="pi-note"><b>မှတ်ချက်</b>${escapeHtml(note)}</div>
        <div>
          <div class="pi-count"><span>စာရင်းအရေအတွက်</span><b>${lines.length}</b></div>
          <div class="pi-total">
            <span class="pi-total-label">${paid ? "ရှင်းပြီးငွေ" : "တောင်းခံငွေ"}</span>
            <span class="pi-total-amount">${amount(total)} <small>${escapeHtml(currencyLabel)}</small></span>
          </div>
        </div>
      </div>
    </div>
    <div class="pi-footer">${footer}</div>
  </div></div>`;
}
