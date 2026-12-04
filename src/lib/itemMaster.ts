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

export function itemLabelHtml(item: { name: string; labelName?: string | null; barcode?: string | null }): string {
  const title = stickerName(item);
  const code = item.barcode?.trim() || "";
  const text = (value: string) => value.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${text(title)}</title>
<style>
  @page { size: 50mm 30mm; margin: 2mm; }
  body { margin: 0; font-family: Arial, sans-serif; text-align: center; }
  h1 { font-size: 11px; line-height: 1.25; margin: 0 0 4px; font-weight: 700; }
  .code { font-family: ui-monospace, monospace; font-size: 12px; letter-spacing: 0.5px; }
</style></head><body>
<h1>${text(title)}</h1>
${code ? `<div class="code">${text(code)}</div>` : ""}
<script>window.onload=function(){window.print();}<\/script>
</body></html>`;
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
