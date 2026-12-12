import { describe, expect, it } from "vitest";
import { groupByModel, priceSpan } from "@/lib/variants";

const item = (
  id: string,
  extra: Partial<{
    name: string;
    model: string | null;
    variant: string | null;
    trackSerial: boolean;
    category: string | { name: string; parentName?: string | null };
    parentCategory: string;
  }> = {},
) => ({
  id,
  name: extra.name ?? id,
  model: extra.model ?? null,
  variant: extra.variant ?? null,
  trackSerial: extra.trackSerial,
  category: extra.category,
  parentCategory: extra.parentCategory,
});

describe("groupByModel", () => {
  it("keeps two second-hand IMEI phones with the same model as separate rows", () => {
    const groups = groupByModel([
      item("a", {
        name: "Infinix Hot 40i 8/128",
        model: "Infinix Hot 40i",
        trackSerial: true,
        category: { name: "Phone Second" },
      }),
      item("b", {
        name: "Infinix Hot 40i 8/256 Yellow",
        model: "Infinix Hot 40i",
        variant: "8/256 Yellow",
        trackSerial: true,
        category: { name: "Second", parentName: "Phone" },
      }),
    ]);
    expect(groups.map((g) => [g.model, g.items.map((i) => i.id)])).toEqual([
      ["Infinix Hot 40i 8/128", ["a"]],
      ["Infinix Hot 40i 8/256 Yellow", ["b"]],
    ]);
  });

  it("keeps a second-hand phone ungrouped even when IMEI tracking is off", () => {
    const groups = groupByModel([
      item("a", { name: "Redmi Note 12 4/128", model: "Redmi Note 12", category: "Phone Second" }),
      item("b", { name: "Redmi Note 12 6/128", model: "Redmi Note 12", category: "Second", parentCategory: "Phone" }),
      item("c", { name: "Redmi Note 12 8/256", model: "Redmi Note 12", category: "Phone › Second" }),
    ]);
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([["a"], ["b"], ["c"]]);
  });

  it("keeps phones filed under Phone › Second › a brand as their own rows", () => {
    const groups = groupByModel([
      item("a", { name: "iPhone 11 64GB", model: "iPhone 11", trackSerial: true, category: { name: "iPhone", parentName: "Phone › Second" } }),
      item("b", { name: "iPhone 11 128GB", model: "iPhone 11", trackSerial: true, category: { name: "iPhone", parentName: "Phone › Second" } }),
    ]);
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([["a"], ["b"]]);
  });

  it("still groups a real non-IMEI colour/GB variant set", () => {
    const groups = groupByModel([
      item("hi", { name: "iPhone 13 256GB Black", model: "IPHONE 13", variant: "256GB · Black", category: "Phone New" }),
      item("lo", { name: "iPhone 13 128GB Blue", model: "iPhone 13", variant: "128GB · Blue", category: { name: "New", parentName: "Phone" } }),
      item("cable", { name: "Type-C Cable", category: "Accessories" }),
    ]);
    expect(groups.map((g) => [g.model, g.items.map((i) => i.id)])).toEqual([
      ["IPHONE 13", ["lo", "hi"]],
      ["Type-C Cable", ["cable"]],
    ]);
  });

  it("does not pull an IMEI phone into a new-stock group that shares its model", () => {
    const groups = groupByModel([
      item("v1", { name: "iPhone 13 128GB", model: "iPhone 13", variant: "128GB", category: { name: "New", parentName: "Phone" } }),
      item("v2", { name: "iPhone 13 256GB", model: "iPhone 13", variant: "256GB", category: "Phone New" }),
      item("used", { name: "iPhone 13 128GB scratch", model: "iPhone 13", trackSerial: true, category: "Phone New" }),
    ]);
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([["v1", "v2"], ["used"]]);
    expect(groups[1].model).toBe("iPhone 13 128GB scratch");
  });
});

describe("priceSpan", () => {
  it("leaves a zero sell price out of the range when another price is set", () => {
    expect(priceSpan([0n, 250_000_00n, 180_000_00n])).toEqual({ low: 180_000_00n, high: 250_000_00n });
  });

  it("stays at zero when every price is zero", () => {
    expect(priceSpan([0n, 0n])).toEqual({ low: 0n, high: 0n });
    expect(priceSpan([])).toEqual({ low: 0n, high: 0n });
  });
});
