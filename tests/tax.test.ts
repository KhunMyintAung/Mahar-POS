import { describe, expect, it } from "vitest";
import {
  computeTax,
  DEFAULT_TAX_SETTINGS,
  parseTaxSettings,
  TAX_SETTINGS_KEY,
  taxSettingsSchema,
} from "../src/lib/tax";

describe("computeTax exclusive", () => {
  it("adds the tax on top of the taxable amount", () => {
    expect(computeTax(100_00n, { rate: 5, mode: "EXCLUSIVE" })).toEqual({ taxAmount: 5_00n, total: 105_00n });
    expect(computeTax(100_00n, { rate: 2.5, mode: "EXCLUSIVE" })).toEqual({ taxAmount: 2_50n, total: 102_50n });
  });

  it("rounds to the nearest minor unit, half up", () => {
    // 9.99 at 5% is 0.4995 of tax: 50 minor units.
    expect(computeTax(9_99n, { rate: 5, mode: "EXCLUSIVE" }).taxAmount).toBe(50n);
    // Exactly half a minor unit rounds up; just under half rounds down.
    expect(computeTax(10_50n, { rate: 5, mode: "EXCLUSIVE" }).taxAmount).toBe(53n);
    expect(computeTax(10_49n, { rate: 5, mode: "EXCLUSIVE" }).taxAmount).toBe(52n);
  });
});

describe("computeTax inclusive", () => {
  it("takes the tax out of a total that already contains it", () => {
    expect(computeTax(105_00n, { rate: 5, mode: "INCLUSIVE" })).toEqual({ taxAmount: 5_00n, total: 105_00n });
    // 100.00 at 10% inclusive holds 9.0909… of tax.
    expect(computeTax(100_00n, { rate: 10, mode: "INCLUSIVE" })).toEqual({ taxAmount: 9_09n, total: 100_00n });
  });

  it("rounds half up and never changes the total", () => {
    expect(computeTax(101n, { rate: 100, mode: "INCLUSIVE" })).toEqual({ taxAmount: 51n, total: 101n });
  });
});

describe("computeTax edges", () => {
  it("zero rate and zero taxable take no tax either way", () => {
    expect(computeTax(100_00n, { rate: 0, mode: "EXCLUSIVE" })).toEqual({ taxAmount: 0n, total: 100_00n });
    expect(computeTax(100_00n, { rate: 0, mode: "INCLUSIVE" })).toEqual({ taxAmount: 0n, total: 100_00n });
    expect(computeTax(0n, { rate: 5, mode: "EXCLUSIVE" })).toEqual({ taxAmount: 0n, total: 0n });
    expect(computeTax(0n, { rate: 5, mode: "INCLUSIVE" })).toEqual({ taxAmount: 0n, total: 0n });
  });
});

describe("parseTaxSettings", () => {
  it("defaults when nothing usable is stored", () => {
    for (const value of [undefined, null, "", "not json", 42, {}, []]) {
      expect(parseTaxSettings(value)).toEqual(DEFAULT_TAX_SETTINGS);
    }
    expect(TAX_SETTINGS_KEY).toBe("tax");
    expect(DEFAULT_TAX_SETTINGS).toEqual({ enabled: false, rate: 5, name: "အခွန်", mode: "EXCLUSIVE" });
  });

  it("reads a JSON string and an object the same way", () => {
    const stored = { enabled: true, rate: 7.5, name: "VAT", mode: "INCLUSIVE" };
    expect(parseTaxSettings(stored)).toEqual(stored);
    expect(parseTaxSettings(JSON.stringify(stored))).toEqual(stored);
  });

  it("clamps the rate and falls back per field", () => {
    expect(parseTaxSettings({ rate: 150 }).rate).toBe(100);
    expect(parseTaxSettings({ rate: -3 }).rate).toBe(0);
    expect(parseTaxSettings({ rate: "5" }).rate).toBe(5);
    expect(parseTaxSettings({ enabled: "true" }).enabled).toBe(false);
    expect(parseTaxSettings({ mode: "SIDEWAYS" }).mode).toBe("EXCLUSIVE");
    // One bad field does not lose the rest.
    expect(parseTaxSettings({ enabled: true, rate: "x", name: "VAT", mode: "INCLUSIVE" }))
      .toEqual({ enabled: true, rate: 5, name: "VAT", mode: "INCLUSIVE" });
  });

  it("trims the name, caps it at 40 characters and falls back when blank", () => {
    expect(parseTaxSettings({ name: "  VAT  " }).name).toBe("VAT");
    expect(parseTaxSettings({ name: "x".repeat(60) }).name).toBe("x".repeat(40));
    expect(parseTaxSettings({ name: "   " }).name).toBe("အခွန်");
    expect(parseTaxSettings({ name: 7 }).name).toBe("အခွန်");
  });
});

describe("taxSettingsSchema", () => {
  it("accepts a full setting and fills defaults for the rest", () => {
    expect(taxSettingsSchema.parse({ enabled: true, rate: 5, name: "အခွန်", mode: "INCLUSIVE" }))
      .toEqual({ enabled: true, rate: 5, name: "အခွန်", mode: "INCLUSIVE" });
    expect(taxSettingsSchema.parse({})).toEqual(DEFAULT_TAX_SETTINGS);
  });

  it("rejects an out-of-range rate, a long name and an unknown mode", () => {
    expect(taxSettingsSchema.safeParse({ rate: 101 }).success).toBe(false);
    expect(taxSettingsSchema.safeParse({ rate: -1 }).success).toBe(false);
    expect(taxSettingsSchema.safeParse({ name: "x".repeat(41) }).success).toBe(false);
    expect(taxSettingsSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(taxSettingsSchema.safeParse({ mode: "SIDEWAYS" }).success).toBe(false);
  });
});
