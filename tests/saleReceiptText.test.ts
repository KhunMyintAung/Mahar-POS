import { describe, expect, it } from "vitest";
import { receiptHasOwnLanguage, receiptText } from "@/lib/saleReceiptText";

describe("sale receipt wording", () => {
  it("is one language at a time: Myanmar, English or Thai", () => {
    expect(receiptText("en").title).toBe("Sale Receipt");
    expect(receiptText("mm").title).toBe("အရောင်း ပြေစာ");
    expect(receiptText("th").title).toMatch(/[\u0E00-\u0E7F]/);
    expect(receiptText("mm").total).not.toMatch(/[A-Za-z]/);
    expect(receiptText("en").total).toBe("Total");
    expect(receiptText("th").total).not.toMatch(/[\u1000-\u109F]/);
  });

  it("has every label in each language, none left empty", () => {
    const en = receiptText("en");
    const mm = receiptText("mm");
    const th = receiptText("th");
    expect(Object.keys(mm).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(th).sort()).toEqual(Object.keys(en).sort());
    for (const value of [...Object.values(en), ...Object.values(mm), ...Object.values(th)]) {
      expect(value).toBeTruthy();
    }
  });

  it("is already in the app language, so the page language pass leaves the slip", () => {
    expect(receiptHasOwnLanguage("THB")).toBe(true);
    expect(receiptHasOwnLanguage("USD")).toBe(true);
    expect(receiptHasOwnLanguage("MMK")).toBe(true);
  });
});
