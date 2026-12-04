import { describe, expect, it } from "vitest";
import { buildTextReceipt, rawbtUrl, WIDTH_80MM } from "@/lib/thermalReceipt";
import { DOTS_58MM, DOTS_80MM, dotsForPaper, escposRaster, monoFromRgba, rawbtHandoff, rawbtImageUrl } from "@/lib/rawbtImage";
import type { ReceiptData } from "@/components/SaleReceipt";

const sale: ReceiptData = {
  txnNo: "SAL-MM", at: "2026-12-04T08:00:00.000Z", shopName: "မဟာရွှေ",
  lines: [{ name: "ဖုန်းကြိုး", quantity: 1, unitPrice: 1500 }],
  subtotal: 1500, discount: 0, total: 1500, paid: 1500, change: 0, credit: 0,
};

describe("RawBT image payload", () => {
  it("keeps 58mm at 384 dots and 80mm at 576, beside the text columns", () => {
    expect(dotsForPaper(58)).toBe(DOTS_58MM);
    expect(dotsForPaper(80)).toBe(DOTS_80MM);
    expect(DOTS_58MM).toBe(384);
    expect(DOTS_80MM).toBe(576);
    const text = buildTextReceipt(sale, WIDTH_80MM);
    expect(text.split("\n")[0].length).toBeLessThanOrEqual(WIDTH_80MM);
  });

  it("packs a black pixel as GS v 0 raster, not as Unicode text", () => {
    const pixels = new Uint8Array(8);
    pixels[0] = 1;
    const raster = escposRaster(pixels, 8, 1);
    expect([...raster.slice(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 1, 0, 1, 0]);
    expect(raster[8]).toBe(0x80);
    const url = rawbtImageUrl(raster);
    const bytes = Buffer.from(url.slice("rawbt:base64,".length), "base64");
    expect([...bytes.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...bytes.slice(2, 6)]).toEqual([0x1d, 0x76, 0x30, 0x00]);
    expect(bytes.subarray(0, 3)).not.toEqual(Buffer.from([0x1b, 0x74, 0xff]));
  });

  it("sends RawBT the picture when one was drawn, and the old text link only as a fallback", () => {
    const text = buildTextReceipt(sale, WIDTH_80MM);
    const pixels = new Uint8Array(DOTS_80MM);
    pixels[0] = 1;
    const raster = escposRaster(pixels, DOTS_80MM, 1);
    const image = rawbtHandoff(text, raster);
    const bytes = Buffer.from(image.slice("rawbt:base64,".length), "base64");
    expect(image.startsWith("rawbt:base64,")).toBe(true);
    expect([...bytes.slice(2, 6)]).toEqual([0x1d, 0x76, 0x30, 0x00]);
    expect(bytes.subarray(2).toString("utf8")).not.toContain("ဖုန်းကြိုး");
    expect(rawbtHandoff(text, null)).toBe(rawbtUrl(text));
  });

  it("turns dark canvas pixels into black and leaves white paper blank", () => {
    const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]);
    expect([...monoFromRgba(rgba, 2, 1)]).toEqual([1, 0]);
  });
});
