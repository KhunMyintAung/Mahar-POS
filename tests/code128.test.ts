import { describe, expect, it } from "vitest";
import { code128Bars, code128DataUrl, code128Symbols } from "@/lib/code128";

describe("Code 128 stickers", () => {
  it("matches the bars a scanner reads for a letter, a SKU and a digit code", () => {
    expect(code128Symbols("A")).toEqual([104, 33, 34]);
    expect(code128Bars("A")).toBe("1101001000010100011000100010110001100011101011");
    expect(code128Bars("LCD-TL")).toBe("11010010000100011011101000100011010110001000100110111001101110001010001101110110000101001100011101011");
    expect(code128Bars("333")).toBe("11010011100101000110001011110111011001011100111101001001100011101011");
    expect(code128Bars("12345678")).toBe("1101001110010110011100100010110001110001011011000010100100011101101100011101011");
    expect(code128Bars("1111111111111")).toBe("110100111001100010010011000100100110001001001100010010011000100100110001001001011110111010011100110110100010001100011101011");
  });

  it("draws an SVG for a scannable code and refuses one a scanner would not read back", () => {
    const image = code128DataUrl("8851234567890");
    expect(image?.url.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(image && image.modules).toBeGreaterThan(40);
    expect(code128Bars("")).toBeNull();
    expect(code128Bars("မဟာ")).toBeNull();
    expect(code128DataUrl("မ")).toBeNull();
  });
});
