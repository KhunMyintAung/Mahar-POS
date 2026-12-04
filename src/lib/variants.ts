/** Variants, the light way: an item may name the model it belongs to ("iPhone 13") and what
 *  sets it apart ("128GB · Blue"). New-stock items with the same model are shown together;
 *  each is still an item of its own, with its own price, stock and SKU.
 *
 *  An IMEI-tracked unit, and a second-hand phone (Phone Second, Phone › Second, …), is one
 *  phone. Those stay separate rows — their own IMEI, SKU and price — even when the model
 *  text matches. They were not created as variants of a parent. */

import { isSecondHandPhone } from "./itemCategoryPresets";

export interface Variantable {
  id: string;
  name: string;
  model?: string | null;
  variant?: string | null;
  /** Each unit has its own IMEI. These never collapse into a model group. */
  trackSerial?: boolean | null;
  /** Leaf name ("Phone Second"), a path, or { name, parentName } as the item APIs return it. */
  category?: string | { name?: string | null; parentName?: string | null } | null;
  /** When `category` is only the leaf ("Second"), the parent ("Phone"). */
  parentCategory?: string | null;
}

export interface ModelGroup<T> {
  key: string;
  /** The model's name, or the item's own name when it stands alone. */
  model: string;
  items: T[];
}

const keyOf = (model: string) => model.trim().toLowerCase().replace(/\s+/g, " ");

/** "Phone Second", or "Phone" + "Second" for a sub-category. Empty when there is none. */
function categoryText(item: Variantable): string {
  const c = item.category;
  if (c && typeof c === "object") return [c.parentName, c.name].map((p) => p?.trim()).filter(Boolean).join(" ");
  return [item.parentCategory, typeof c === "string" ? c : ""].map((p) => p?.trim()).filter(Boolean).join(" ");
}

/** The model a new-stock item shares with its colour/GB siblings, or null when this item
 *  stands alone: no model, an IMEI on every unit, or a second-hand handset. */
function sharedModel(item: Variantable): string | null {
  const model = item.model?.trim();
  if (!model || item.trackSerial || isSecondHandPhone(categoryText(item))) return null;
  return model;
}

/** Items grouped under their model, in the order the first of each group appears. An item
 *  with no model, an IMEI-tracked unit, and a second-hand phone are each a group of one,
 *  named with the item's own name so two phones of one model do not look like one card. */
export function groupByModel<T extends Variantable>(items: T[]): ModelGroup<T>[] {
  const groups = new Map<string, ModelGroup<T>>();
  for (const item of items) {
    const model = sharedModel(item);
    const key = model ? `m:${keyOf(model)}` : `i:${item.id}`;
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key, model: model || item.name, items: [item] });
  }
  for (const g of groups.values()) {
    if (g.items.length > 1) g.items.sort((a, b) => variantLabel(a).localeCompare(variantLabel(b), undefined, { numeric: true }));
  }
  return [...groups.values()];
}

/** What a variant is called beside its model: its variant, or else its full name. */
export function variantLabel(item: Variantable): string {
  return item.variant?.trim() || item.name;
}

/** The full name of a new variant: "iPhone 13" + "128GB Blue" → "iPhone 13 128GB Blue". */
export function variantName(model: string, variant: string): string {
  return [model.trim(), variant.trim()].filter(Boolean).join(" ");
}

/** Lowest and highest selling price in a variant group. A 0 is a price not filled in yet,
 *  so one missing price does not paint the summary as "0 – 250,000". When every price is
 *  0 (or there are none), the span is 0. */
export function priceSpan(values: readonly bigint[]): { low: bigint; high: bigint } {
  const priced = values.filter((v) => v > 0n);
  const use = priced.length > 0 ? priced : values;
  let low = use[0] ?? 0n;
  let high = low;
  for (const v of use) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  return { low, high };
}
