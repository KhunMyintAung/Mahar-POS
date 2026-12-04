import type { Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";

/** Extra barcodes and compatible-model tags on one item. The item itself stays the only
 *  stock record: a scan of any of its barcodes, and a search for any phone it fits, land here. */

function cleanCode(code: string): string {
  return code.trim().replace(/\s+/g, "");
}

function cleanTag(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, 80);
}

export async function assertBarcodeFree(tx: Tx, opts: { businessId: string; code: string; itemId?: string }) {
  const code = cleanCode(opts.code);
  if (!code) return;
  const other = await tx.item.findFirst({
    where: {
      businessId: opts.businessId,
      deletedAt: null,
      barcode: { equals: code, mode: "insensitive" },
      ...(opts.itemId ? { id: { not: opts.itemId } } : {}),
    },
    select: { name: true },
  });
  if (other) throw new ApiError(409, `This barcode is already on ${other.name}`);
  const extra = await tx.itemBarcode.findFirst({
    where: {
      businessId: opts.businessId,
      code: { equals: code, mode: "insensitive" },
      item: { deletedAt: null },
      ...(opts.itemId ? { itemId: { not: opts.itemId } } : {}),
    },
    select: { item: { select: { name: true } } },
  });
  if (extra) throw new ApiError(409, `This barcode is already on ${extra.item.name}`);
}

/** Replace the extra barcodes. The item's own barcode is not stored again here. */
export async function setExtraBarcodes(tx: Tx, opts: { businessId: string; itemId: string; codes: readonly string[]; primary?: string | null }) {
  const primary = cleanCode(opts.primary ?? "").toLowerCase();
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of opts.codes) {
    const code = cleanCode(raw);
    const key = code.toLowerCase();
    if (!code || key === primary || seen.has(key)) continue;
    seen.add(key);
    await assertBarcodeFree(tx, { businessId: opts.businessId, code, itemId: opts.itemId });
    unique.push(code);
  }
  await tx.itemBarcode.deleteMany({ where: { itemId: opts.itemId } });
  if (unique.length === 0) return;
  try {
    await tx.itemBarcode.createMany({ data: unique.map((code) => ({ businessId: opts.businessId, itemId: opts.itemId, code })) });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw new ApiError(409, "This barcode is already on another item");
    throw error;
  }
}

/** A scan of a code no item has yet. The first code becomes the item's barcode; a later one
 *  is kept beside it, so the old sticker still works. */
export async function addBarcode(tx: Tx, opts: { businessId: string; itemId: string; code: string }) {
  const code = cleanCode(opts.code);
  if (!code) throw new ApiError(422, "Enter a barcode");
  const item = await tx.item.findFirst({
    where: { id: opts.itemId, businessId: opts.businessId, deletedAt: null },
    select: { id: true, barcode: true, barcodes: { select: { code: true } } },
  });
  if (!item) throw new ApiError(404, "Item not found");
  const owned = [item.barcode, ...item.barcodes.map((b) => b.code)].some((c) => c?.toLowerCase() === code.toLowerCase());
  if (owned) return { barcode: item.barcode, added: false as const };
  await assertBarcodeFree(tx, { businessId: opts.businessId, code, itemId: item.id });
  if (!item.barcode) {
    await tx.item.update({ where: { id: item.id }, data: { barcode: code } });
    return { barcode: code, added: true as const };
  }
  await tx.itemBarcode.create({ data: { businessId: opts.businessId, itemId: item.id, code } });
  return { barcode: item.barcode, added: true as const };
}

export async function setModelTags(tx: Tx, opts: { businessId: string; itemId: string; names: readonly string[] }) {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of opts.names) {
    const name = cleanTag(raw);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    unique.push(name);
    if (unique.length >= 40) break;
  }
  await tx.itemModelTag.deleteMany({ where: { itemId: opts.itemId } });
  if (unique.length === 0) return;
  await tx.itemModelTag.createMany({ data: unique.map((name) => ({ businessId: opts.businessId, itemId: opts.itemId, name })) });
}

/** Drop relation rows the list does not need to show as objects. */
export function withAliases<T extends { barcodes?: { code: string }[]; modelTags?: { name: string }[] }>(item: T) {
  const { barcodes, modelTags, ...rest } = item;
  return {
    ...rest,
    extraBarcodes: (barcodes ?? []).map((b) => b.code),
    compatibleModels: (modelTags ?? []).map((t) => t.name),
  };
}
