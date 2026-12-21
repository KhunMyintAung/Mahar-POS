import type { ReceiptData } from "@/components/SaleReceipt";
import type { RepairVoucherData } from "@/components/RepairVoucher";
import { REPAIR_STATUS_LABELS, type RepairStatus } from "@/lib/repairStatus";
import { receiptText, taxReceiptLabel } from "@/lib/saleReceiptText";
import { voucherText } from "@/lib/repairVoucherText";
import { readAppLanguage, receiptLanguage } from "@/lib/slipLanguage";
import type { AppLanguage } from "@/lib/currency";
import { businessDateOf, shopZone } from "@/lib/dates";

/** The slip as plain text for RawBT and the share-to-print-app path.
 *
 *  A counter's printer is an Xprinter-class roll printer paired over Bluetooth, and those
 *  are not printers as far as a browser is concerned — there is no driver behind
 *  window.print(), so the browser offers Save as PDF and nothing else. The way through on
 *  Android is RawBT, which every shop with one of these already has. The share sheet
 *  sends this text. RawBT itself is handed a picture of the same slip (lib/rawbtImage.ts),
 *  because an M810's text fonts are ASCII only and Myanmar comes out wrong as Unicode.
 *  The PC print window is a separate HTML page and does not use this file.
 *
 *  So the output is columns of characters, not a layout. An 80mm roll at the usual font
 *  is 48 characters (576 dots / 12). Phone printing does not send this text to RawBT:
 *  it prints a picture of the on-screen slip. This text is the share fallback and the
 *  picture's fallback when the preview cannot be drawn.
 */

/** Characters across the 80mm roll in the printer's normal font. */
export const WIDTH_80MM = 48;

export function columnsForPaper(): number {
  return WIDTH_80MM;
}

/** Columns for the roll. A stored 58mm choice is not read. */
export function deviceTextColumns(): number {
  return WIDTH_80MM;
}

function money(value: number): string {
  return (value || 0).toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/** Pad a name and an amount to the full width, amount hard against the right.
 *
 *  When the two would collide the name gives way, because a price that has lost a digit is
 *  worse than a name that has lost a letter — one is a wrong number, the other is still
 *  recognisable to whoever is holding the goods.
 */
export function row(left: string, right: string, width = deviceTextColumns()): string {
  const room = width - right.length - 1;
  if (room < 1) return right.slice(-width);
  const name = left.length > room ? left.slice(0, room) : left;
  return name + " ".repeat(width - name.length - right.length) + right;
}

export function centre(text: string, width = deviceTextColumns()): string {
  if (text.length >= width) return text.slice(0, width);
  const left = Math.floor((width - text.length) / 2);
  return " ".repeat(left) + text;
}

/** Split one unspaced run (a long Burmese name has no spaces to break at) into
 *  chunks that fit, by grapheme cluster so a stacked vowel is never cut from
 *  its letter. Nothing is dropped: every chunk is printed. */
function hardWrap(word: string, width: number): string[] {
  if (word.length <= width) return [word];
  const clusters = typeof Intl !== "undefined" && "Segmenter" in Intl
    ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word)].map((part) => part.segment)
    : [...word];
  const chunks: string[] = [];
  let chunk = "";
  for (const cluster of clusters) {
    if (chunk && chunk.length + cluster.length > width) {
      chunks.push(chunk);
      chunk = cluster;
    } else {
      chunk += cluster;
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

/** Break a long product or customer name over as many lines as it needs. */
export function wrap(text: string, width = deviceTextColumns()): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    for (const part of hardWrap(word, width)) {
      if (!line) {
        line = part;
      } else if (line.length + 1 + part.length <= width) {
        line += ` ${part}`;
      } else {
        lines.push(line);
        line = part;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function buildTextReceipt(data: ReceiptData, width = deviceTextColumns()): string {
  const rule = "-".repeat(width);
  const lines: string[] = [];
  const t = receiptText(receiptLanguage(data.currency));

  lines.push(centre(data.shopName, width));
  lines.push(centre(t.title, width));
  if (data.shopPhone) lines.push(centre(data.shopPhone, width));
  if (data.shopAddress) for (const part of wrap(data.shopAddress, width)) lines.push(centre(part, width));
  lines.push(rule);

  lines.push(data.txnNo);
  lines.push(new Date(data.at).toLocaleString("en-GB", { hour12: false, timeZone: shopZone() }));
  if (data.customerName) lines.push(`${t.customer}: ${data.customerName}`);
  if (data.cashierName) lines.push(`${t.cashier}: ${data.cashierName}`);
  lines.push(rule);

  for (const line of data.lines) {
    // The name gets its own line so a long one never squeezes the numbers.
    for (const part of wrap(line.name, width)) lines.push(part);
    lines.push(line.unitPrice === 0
      ? row(`  ${line.quantity} x ${t.foc}`, t.foc, width)
      : row(`  ${line.quantity} x ${money(line.unitPrice)}`, money(line.quantity * line.unitPrice), width));
  }
  lines.push(rule);

  lines.push(row(t.subtotal, money(data.subtotal), width));
  if (data.discount > 0) lines.push(row(t.discount, `-${money(data.discount)}`, width));
  if ((data.taxAmount ?? 0) > 0) lines.push(row(taxReceiptLabel(data.taxName, data.taxRate, data.taxMode), money(data.taxAmount!), width));
  lines.push(row(t.total, `${money(data.total)}${data.currency ? ` ${data.currency}` : ""}`, width));
  lines.push(row(t.paid, money(data.paid), width));
  if (data.change > 0) lines.push(row(t.change, money(data.change), width));
  if (data.credit > 0) lines.push(row(t.owing, money(data.credit), width));

  lines.push(rule);
  lines.push(centre(t.thanks, width));
  // Blank lines so the last line clears the tear-off edge on printers with no cutter.
  lines.push("", "", "");

  return lines.join("\n");
}

/** App language, then the voucher's own language, then the shop currency. */
export function repairSlipLanguage(data: { language?: AppLanguage; currency?: string }): AppLanguage {
  return readAppLanguage() ?? data.language ?? (data.currency === "THB" ? "th" : "en");
}

/** A repair voucher or receipt as plain text, for the same Bluetooth print app. */
export function buildTextRepair(data: RepairVoucherData, width = deviceTextColumns()): string {
  const rule = "-".repeat(width);
  const lines: string[] = [];
  const receipt = data.status === "DELIVERED";
  const t = voucherText(repairSlipLanguage(data));
  const amount = (value: number) => `${money(value)}${data.currency ? ` ${data.currency}` : ""}`;
  const push = (text: string) => {
    for (const part of wrap(text, width)) lines.push(part);
  };

  lines.push(centre(data.shopName || "Mahar Mini POS", width));
  if (data.shopPhone) lines.push(centre(data.shopPhone, width));
  if (data.shopAddress) push(data.shopAddress);
  if (data.tagline) lines.push(centre(data.tagline, width));
  lines.push(centre(receipt ? t.receiptTitle : t.voucherTitle, width));
  lines.push(rule);
  lines.push(data.jobNo.length > width ? data.jobNo.slice(0, width) : data.jobNo);
  const parsed = new Date(data.at);
  const day = Number.isNaN(parsed.getTime()) ? data.at.slice(0, 10) : businessDateOf(parsed);
  if (/^\d{4}-\d{2}-\d{2}/.test(day)) lines.push(day);
  if (data.customerName) push(`${t.name}: ${data.customerName}`);
  if (data.customerPhone) push(data.customerPhone);
  const device = [data.deviceBrand, data.deviceModel].filter(Boolean).join(" ");
  if (device) push(device);
  if (data.imei) push(`IMEI: ${data.imei}`);
  if (data.problem) push(data.problem);
  if (data.accessories) push(`${t.accessories}: ${data.accessories}`);
  const status = t.statuses[data.status as RepairStatus] ?? REPAIR_STATUS_LABELS[data.status as RepairStatus] ?? data.status;
  lines.push(status.length > width ? status.slice(0, width) : status);
  lines.push(rule);

  const charged = data.finalCost > 0 ? data.finalCost : data.estimatedCost;
  lines.push(row(data.finalCost > 0 ? t.charge : t.estimated, charged > 0 ? amount(charged) : "-", width));
  lines.push(row(data.finalCost > 0 ? t.paid : t.deposit, amount(data.paidAmount), width));
  if (charged > 0) lines.push(row(t.balance, amount(Math.max(0, charged - data.paidAmount)), width));
  lines.push(rule);
  if (!receipt && data.terms?.length) {
    for (const term of data.terms) push(term);
  } else {
    lines.push(centre(t.thanks, width));
  }
  lines.push("", "", "");
  return lines.join("\n");
}

/** The link that hands the slip to RawBT.
 *
 *  Base64 rather than the text form: a receipt contains #, & and newlines, and those do
 *  not survive being put in a URL as they are.
 *  RawBT's ESC t 255 mode interprets the following bytes as UTF-8, so Myanmar text is
 *  rendered as Unicode rather than being interpreted in a printer's legacy code page.
 */
export function rawbtUrl(text: string): string {
  const bytes = new TextEncoder().encode(text);
  // Keep the code-page selector as raw bytes: UTF-8 encoding U+00FF would change 0xff.
  let binary = "\x1b\x74\xff";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `rawbt:base64,${btoa(binary)}`;
}
