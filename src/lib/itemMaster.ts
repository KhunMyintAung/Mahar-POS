import { code128DataUrl } from "@/lib/code128";
import { asCurrency } from "@/lib/currency";
import { fmtMoneyPlain } from "@/lib/format";
import { matchesWords, searchWords, wordForms } from "@/lib/searchWords";

/** One stock-holding item that fits many phones: a short sticker name, the model tags, and
 *  every barcode that should take stock from this same item. */

export interface AliasItem {
  id?: string;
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
  return [item.sku, item.barcode, ...(item.extraBarcodes ?? []), item.id ? autoBarcode(item) : null]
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

/** Label rolls for the YAEN APrinter M810. The page is the label itself, exact
 *  width and height: a 50x20 roll is 50mm wide, not an 80mm page with the
 *  sticker centred on it, which printed shifted right and clipped. */
export const LABEL_SIZES = [
  { id: "50x20", widthMm: 50, heightMm: 20 },
  { id: "40x30", widthMm: 40, heightMm: 30 },
  { id: "50x30", widthMm: 50, heightMm: 30 },
  { id: "60x40", widthMm: 60, heightMm: 40 },
  { id: "80x40", widthMm: 80, heightMm: 40 },
  { id: "80x50", widthMm: 80, heightMm: 50 },
] as const;

export function labelSizeOf(id: string | null | undefined): (typeof LABEL_SIZES)[number] {
  return LABEL_SIZES.find((s) => s.id === id) ?? LABEL_SIZES[0];
}

/** How many copies of each sticker. Blank or nonsense becomes 1; the roll is not asked for hundreds. */
/** Printer calibration for a label roll: the liner gap between labels and a
 *  vertical shift, both in mm, so print lands on the label not the liner.
 *  Gap 0-10mm, offset -10..10mm (negative moves print up). */
export interface LabelCalibration { gapMm: number; offsetMm: number }
export const DEFAULT_LABEL_CALIBRATION: LabelCalibration = { gapMm: 2, offsetMm: 0 };
export function labelCalibration(value: unknown): LabelCalibration {
  const raw = (value ?? {}) as Partial<Record<keyof LabelCalibration, unknown>>;
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback;
  };
  return {
    gapMm: num(raw.gapMm, DEFAULT_LABEL_CALIBRATION.gapMm, 0, 10),
    offsetMm: num(raw.offsetMm, DEFAULT_LABEL_CALIBRATION.offsetMm, -10, 10),
  };
}

export function labelCopies(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(50, Math.floor(n));
}

export interface StickerItem {
  id?: string;
  name: string;
  labelName?: string | null;
  barcode?: string | null;
  extraBarcodes?: readonly string[] | null;
  /** Used as the barcode only when the item has none. Scanning already matches a SKU. */
  sku?: string | null;
  /** One phone unit: its IMEI is the barcode on its label. */
  imei?: string | null;
  /** In-stock IMEIs of a phone item: one label per IMEI. Other items leave this empty. */
  imeis?: readonly string[] | null;
  /** Selling price in minor units, the same value the item list formats. */
  sellingPrice?: string | number | bigint | null;
}

/** The barcode made up for an item the shop never gave one, so its label still
 *  carries bars a scanner reads back to this same item (codeMatchesItem knows
 *  it too). From the item id, so it never changes between prints. */
export function autoBarcode(item: { id?: string | null; name?: string | null }): string {
  const fromId = (item.id ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 12);
  if (fromId) return `MP${fromId}`;
  let hash = 0x811c9dc5;
  for (const ch of item.name ?? "") {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `MP${hash.toString(36).toUpperCase().padStart(7, "0")}`;
}

const encodable = (code: string) => code !== "" && code128DataUrl(code) !== null;

/** What a label's bars encode, always something a scanner reads: a phone's
 *  IMEI first, then the item's barcode, an extra barcode, its SKU, and last
 *  the auto barcode when none was entered (or none can be drawn as bars). */
export function stickerCode(item: StickerItem): string {
  const candidates = [
    (item.imei ?? "").replace(/[\s-]/g, ""),
    item.barcode?.trim() ?? "",
    ...(item.extraBarcodes ?? []).map((code) => code.trim()),
    item.sku?.trim() ?? "",
  ];
  return candidates.find(encodable) ?? autoBarcode(item);
}

/** The labels to print: a phone item becomes one label per in-stock IMEI,
 *  every other item one label with its barcode (auto when none was entered). */
export function stickerRows(items: readonly StickerItem[]): StickerItem[] {
  return items.flatMap((item) => {
    const imeis = [...new Set((item.imeis ?? []).map((imei) => imei.replace(/[\s-]/g, "")).filter(Boolean))];
    if (item.imei || imeis.length === 0) return [item];
    return imeis.map((imei) => ({ ...item, imei, imeis: undefined }));
  });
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
 *  then a Code 128 barcode and the selling price. Each page is one label at its exact size, so
 *  name, code and price stay centred on that label. gapMm adds the liner gap between labels for
 *  a continuous raster (RawBT), where there is no page break to advance to the next label. */
export function itemLabelsHtml(
  items: readonly StickerItem[],
  options?: { sizeId?: string; copies?: string | number; autoPrint?: boolean; currency?: string; gapMm?: number; offsetMm?: number },
): string {
  const size = labelSizeOf(options?.sizeId);
  const copies = labelCopies(options?.copies);
  const text = (value: string) => value.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  const stickers = stickerRows(items).flatMap((item) => Array.from({ length: copies }, () => item));
  const small = size.heightMm <= 20;
  // Fill the 20mm label: at 10/11px with 5mm bars the print sat small in
  // the middle with bare label above and below.
  const namePx = small ? 12.5 : size.heightMm <= 30 ? 11 : size.heightMm <= 40 ? 13 : 15;
  const pricePx = small ? 14.5 : size.heightMm <= 30 ? 12 : 14;
  const codePx = small ? 9.5 : 9;
  const barsMm = small ? 6.5 : size.heightMm <= 30 ? 8 : size.heightMm <= 40 ? 11 : 13;
  const { gapMm, offsetMm } = labelCalibration({ gapMm: options?.gapMm ?? 0, offsetMm: options?.offsetMm ?? 0 });
  const body = stickers.map((item) => {
    const title = stickerName(item);
    const code = stickerCode(item);
    const price = stickerPrice(item.sellingPrice, options?.currency);
    const bars = code ? code128DataUrl(code) : null;
    // Scale the bars to the sticker. A long code gets thinner bars rather than running off the roll.
    const moduleMm = bars ? Math.min(0.42, (size.widthMm - 2) / bars.modules) : 0;
    const barsWidth = bars ? Math.round(moduleMm * bars.modules * 10) / 10 : 0;
    const barsHtml = bars
      ? `<img class="bars" alt="" src="${bars.url}" style="width:${barsWidth}mm;height:${barsMm}mm"/>`
      : "";
    const fitPx = small && title.length > 22 ? Math.max(7, Math.floor(namePx * 22 / title.length)) : namePx;
    // Name, price, then the barcode with its number under the bars — the IMEI
    // itself on a phone label, the item barcode (or auto one) on the rest.
    return `<section class="label"><div class="inner"><h1 style="font-size:${fitPx}px">${text(title)}</h1>${price ? `<div class="price">${text(price)}</div>` : ""}${barsHtml}${code ? `<div class="code">${text(code)}</div>` : ""}</div></section>`;
  }).join("");
  const print = options?.autoPrint === false ? "" : "<script>window.onload=function(){window.print();}</script>";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${text(stickers[0] ? stickerName(stickers[0]) : "Labels")}</title>
<style>
  @page { size: ${size.widthMm}mm ${size.heightMm}mm; margin: 0; }
  html, body { margin: 0; padding: 0; }
  body { width: ${size.widthMm}mm; font-family: Arial, "Pyidaungsu", "Myanmar Text", "Noto Sans Myanmar", sans-serif; color: #000; background: #fff; }
  .label { width: ${size.widthMm}mm; height: ${size.heightMm}mm; box-sizing: border-box; display: flex; align-items: center; justify-content: center; page-break-after: always; break-after: page; overflow: hidden; }
  .label + .label { margin-top: ${gapMm}mm; }
  .inner { transform: translateY(${offsetMm}mm); width: 100%; box-sizing: border-box; text-align: center; padding: ${small ? "0.4mm 1.5mm" : "0.6mm 1.5mm"}; }
  h1 { line-height: 1.15; margin: 0; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bars { display: block; margin: ${small ? "0.2mm" : "0.4mm"} auto 0; image-rendering: pixelated; image-rendering: crisp-edges; }
  .code { font-family: ui-monospace, monospace; font-size: ${codePx}px; letter-spacing: 0.3px; line-height: 1.1; white-space: nowrap; overflow: hidden; }
  .price { font-size: ${pricePx}px; font-weight: 700; line-height: 1.1; margin-top: ${small ? "0.1mm" : "0.3mm"}; white-space: nowrap; overflow: hidden; }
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
