import { describe, expect, it } from "vitest";
import { MINI_MART_ITEM_CATEGORIES, PHONE_SHOP_ITEM_CATEGORIES, PRESET_SUBCATEGORIES, isSecondHandPhone, isStickerCategory, itemCategoryPresets } from "@/lib/itemCategoryPresets";
import { phoneCondition } from "@/lib/warranty";

describe("item category presets", () => {
  it("gives a phone shop and a mini mart each their own categories, and others none", () => {
    expect(itemCategoryPresets("MOBILE_SHOP")).toBe(PHONE_SHOP_ITEM_CATEGORIES);
    expect(itemCategoryPresets("MINI_MART")).toBe(MINI_MART_ITEM_CATEGORIES);
    expect(itemCategoryPresets(undefined)).toEqual([]);
  });

  it("gives a mini mart nothing to do with phones", () => {
    const phoneWords = /phone|glass|spare|charger|case|tablet|watch|power bank|memory/i;
    expect(MINI_MART_ITEM_CATEGORIES.filter((c) => phoneWords.test(c))).toEqual([]);
  });

  it("names the phone categories so the till offers the right warranty", () => {
    expect(phoneCondition({ name: "Vivo Y28", category: { name: "Phone New" } })).toBe("NEW");
    expect(phoneCondition({ name: "iPhone 11", category: { name: "Phone Second" } })).toBe("SECOND");
    expect(phoneCondition({ name: "Type-C Cable", category: { name: "Chargers & Cables" } })).toBeNull();
  });

  it("starts a phone shop with Phone, Accessories and Spare Parts; a plain Phone is sold as new", () => {
    expect([...PHONE_SHOP_ITEM_CATEGORIES]).toEqual(["Phone", "Accessories", "Spare Parts"]);
    expect(phoneCondition({ name: "Vivo Y28", category: { name: "Phone" } })).toBe("NEW");
    expect(phoneCondition({ name: "Used iPhone 11", category: { name: "Phone" } })).toBe("SECOND");
    expect(phoneCondition({ name: "Type-C Cable", category: { name: "Accessories" } })).toBeNull();
    // Phone › New and Phone › Second, the preset sub-categories.
    expect(phoneCondition({ name: "Vivo Y28", category: { name: "New", parentName: "Phone" } })).toBe("NEW");
    expect(phoneCondition({ name: "iPhone 11", category: { name: "Second", parentName: "Phone" } })).toBe("SECOND");
    expect(PRESET_SUBCATEGORIES.Phone).toEqual(["New", "Second"]);
  });

  it("treats a brand under Phone › Second as a second-hand phone, same as Second itself", () => {
    expect(isSecondHandPhone("Phone › Second › iPhone")).toBe(true);
    expect(isSecondHandPhone("Phone › New › iPhone")).toBe(false);
  });

  it("offers the sticker fields only for spare parts and glass, including a sub-category", () => {
    expect(isStickerCategory("Spare Parts")).toBe(true);
    expect(isStickerCategory("Spare Part")).toBe(true);
    expect(isStickerCategory("Spare Parts › LCD")).toBe(true);
    expect(isStickerCategory("Glass")).toBe(true);
    expect(isStickerCategory("Glass › iPhone")).toBe(true);
    expect(isStickerCategory("Accessories › Tempered Glass")).toBe(true);
    expect(isStickerCategory("Phone")).toBe(false);
    expect(isStickerCategory("Phone › New")).toBe(false);
    expect(isStickerCategory("Phone › Second")).toBe(false);
    expect(isStickerCategory("Drinks")).toBe(false);
    expect(isStickerCategory("")).toBe(false);
  });
});
