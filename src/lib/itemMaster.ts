import { code128DataUrl } from "@/lib/code128";
import { asCurrency } from "@/lib/currency";
import { fmtMoneyPlain } from "@/lib/format";
import { matchesWords, searchWords, wordForms } from "@/lib/searchWords";

/** One stock-holding item that fits many phones: a short sticker name, the model tags, and
 *  every barcode that should take stock from this same item. */

export interface AliasItem {
  name: string;
  sku?: string | null;
  barcode?: string | null;
  labelName?: string | null;
  model?: string | null;
  fitsModel?: string | null;
  compatibleModels?: readonly string[] | null;
  extraBarcodes?: readonly string[] | null;
}

const contains = (f: string) => ({ contains: f, mode: "insensitive" as const });

/** The item-list search: every typed word must match the name, a tag, a barcode or the sticker name. */
export function itemTextSearch(query: string) {
  return {
    AND: searchWords(query).map((word) => ({
      OR: wordForms(word).flatMap((form) => [
        { name: contains(form) },
        { sku: contains(form) },
        { barcode: contains(form) },
        { labelName: contains(form) },
        { fitsModel: contains(form) },
        { modelTags: { some: { name: contains(form) } } },
        { barcodes: { some: { code: contains(form) } } },
      ]),
    })),
  };
}

export function itemSearchTexts(item: AliasItem): (string | null | undefined)[] {
  return [
    item.name, item.sku, item.barcode, item.labelName, item.model, item.fitsModel,
    ...(item.compatibleModels ?? []),
    ...(item.extraBarcodes ?? []),
  ];
}

/** POS and the item list: "Realme 8 Pro" finds the one item tagged with that phone. */
export function itemMatchesQuery(query: string, item: AliasItem): boolean {
  return matchesWords(query, ...itemSearchTexts(item));
}

function codesOf(item: AliasItem): string[] {
  return [item.sku, item.barcode, ...(item.extraBarcodes ?? [])]
    .map((code) => code?.trim().toLowerCase())
    .filter((code): code is string => Boolean(code));
}

/** True when the scanned code is this item's SKU or any of its barcodes. */
export function codeMatchesItem(item: AliasItem, code: string): boolean {
  const needle = code.trim().toLowerCase();
  return needle !== "" && codesOf(item).includes(needle);
}

export function findItemByCode<T extends AliasItem>(items: readonly T[], code: string): T | undefined {
  return items.find((item) => codeMatchesItem(item, code));
}

/** A scan sells or counts one unit of the single item that owns the code. */
export function scanDeduction<T extends AliasItem & { id: string }>(items: readonly T[], code: string): { itemId: string; quantity: -1 } | null {
  const item = findItemByCode(items, code);
  return item ? { itemId: item.id, quantity: -1 } : null;
}

/** What a barcode sticker prints. The short label when the shop set one. */
export function stickerName(item: { name: string; labelName?: string | null }): string {
  return item.labelName?.trim() || item.name;
}

/** Sizes for the YAEN APrinter M810, an 80mm roll. The width is the sticker;
 *  the roll itself stays 80mm, so a narrower sticker sits in the middle. */
export const LABEL_SIZES = [
  { id: "40x30", widthMm: 40, heightMm: 30 },
  { id: "50x30", widthMm: 50, heightMm: 30 },
  { id: "60x40", widthMm: 60, heightMm: 40 },
  { id: "80x40", widthMm: 80, heightMm: 40 },
  { id: "80x50", widthMm: 80, heightMm: 50 },
] as const;

export type LabelSizeId = (typeof LABEL_SIZES)[number]["id"];

export function labelSizeOf(id: string | null | undefined): (typeof LABEL_SIZES)[number] {
  return LABEL_SIZES.find((s) => s.id === id) ?? LABEL_SIZES[1];
}

/** How many copies of each sticker. Blank or nonsense becomes 1; the roll is not asked for hundreds. */
export function labelCopies(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(50, Math.floor(n));
}

export interface StickerItem {
  name: string;
  labelName?: string | null;
  barcode?: string | null;
  /** Used as the barcode only when the item has none. Scanning already matches a SKU. */
  sku?: string | null;
  /** Selling price in minor units, the same value the item list formats. */
  sellingPrice?: string | number | bigint | null;
}

/** The code a scan already finds this item by: its barcode, or its SKU when it has no barcode. */
export function stickerCode(item: { barcode?: string | null; sku?: string | null }): string {
  const barcode = item.barcode?.trim() ?? "";
  if (barcode) return barcode;
  return item.sku?.trim() ?? "";
}

const STICKER_CURRENCY = { MMK: "KS", THB: "BTH", USD: "US" };

/** The selling price with the shop's print currency. Blank when the item has no price. */
export function stickerPrice(value: string | number | bigint | null | undefined, currency?: string): string {
  if (value === null || value === undefined || value === "") return "";
  try {
    return fmtMoneyPlain(value, STICKER_CURRENCY[asCurrency(currency)]);
  } catch {
    return "";
  }
}

/** One sheet of stickers. Every copy uses the sticker name, then the item name when there is none,
 *  then a Code 128 barcode and the selling price. The page is the 80mm roll; each sticker is the
 *  chosen height, so the M810 feeds one label at a time. */
export function itemLabelsHtml(
  items: readonly StickerItem[],
  options?: { sizeId?: string; copies?: string | number; autoPrint?: boolean; currency?: string },
): string {
  const size = labelSizeOf(options?.sizeId);
  const copies = labelCopies(options?.copies);
  const text = (value: string) => value.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  const stickers = items.flatMap((item) => Array.from({ length: copies }, () => item));
  const namePx = size.heightMm <= 30 ? 11 : size.heightMm <= 40 ? 13 : 15;
  const pricePx = size.heightMm <= 30 ? 12 : 14;
  const barsMm = size.heightMm <= 30 ? 8 : size.heightMm <= 40 ? 11 : 13;
  const body = stickers.map((item) => {
    const title = stickerName(item);
    const code = stickerCode(item);
    const price = stickerPrice(item.sellingPrice, options?.currency);
    const bars = code ? code128DataUrl(code) : null;
    // Scale the bars to the sticker. A long code gets thinner bars rather than running off the roll.
    const moduleMm = bars ? Math.min(0.42, (size.widthMm - 4) / bars.modules) : 0;
    const barsWidth = bars ? Math.round(moduleMm * bars.modules * 10) / 10 : 0;
    const barsHtml = bars
      ? `<img class="bars" alt="" src="${bars.url}" style="width:${barsWidth}mm;height:${barsMm}mm"/>`
      : "";
    return `<section class="label"><div class="inner"><h1>${text(title)}</h1>${barsHtml}${code ? `<div class="code">${text(code)}</div>` : ""}${price ? `<div class="price">${text(price)}</div>` : ""}</div></section>`;
  }).join("");
  const print = options?.autoPrint === false ? "" : "<script>window.onload=function(){window.print();}</script>";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${text(stickers[0] ? stickerName(stickers[0]) : "Labels")}</title>
<style>
  @page { size: 80mm ${size.heightMm}mm; margin: 0; }
  body { margin: 0; width: 80mm; font-family: Arial, "Pyidaungsu", "Myanmar Text", "Noto Sans Myanmar", sans-serif; color: #000; background: #fff; }
  .label { width: 80mm; height: ${size.heightMm}mm; box-sizing: border-box; display: flex; align-items: center; justify-content: center; page-break-after: always; break-after: page; overflow: hidden; }
  .inner { width: ${size.widthMm}mm; max-width: 76mm; text-align: center; padding: 0.6mm 1mm; }
  h1 { font-size: ${namePx}px; line-height: 1.15; margin: 0; font-weight: 700; }
  .bars { display: block; margin: 0.4mm auto 0; image-rendering: pixelated; image-rendering: crisp-edges; }
  .code { font-family: ui-monospace, monospace; font-size: 9px; letter-spacing: 0.3px; line-height: 1.1; }
  .price { font-size: ${pricePx}px; font-weight: 700; line-height: 1.1; margin-top: 0.3mm; }
</style></head><body>
${body}
${print}
</body></html>`;
}

export function itemLabelHtml(item: StickerItem): string {
  return itemLabelsHtml([item]);
}

/** Comma, semicolon or new line. Repeats and blanks dropped; order kept. */
export function parseTagList(raw: string, max = 40): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]/)) {
    const name = part.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= max) break;
  }
  return out;
}

/** Barcode stickers have no spaces. */
export function parseBarcodeList(raw: string, max = 30): string[] {
  return parseTagList(raw, max).map((code) => code.replace(/\s+/g, "")).filter(Boolean);
}
