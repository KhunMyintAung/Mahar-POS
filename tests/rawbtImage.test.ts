import { describe, expect, it } from "vitest";
import { buildTextReceipt, rawbtUrl, WIDTH_80MM } from "@/lib/thermalReceipt";
import { DOTS_80MM, dotsForPaper, dotsForWidthMm, escposRaster, fitRaster, monoFromRgba, printerSetup, rawbtHandoff, rawbtImageUrl } from "@/lib/rawbtImage";
import type { ReceiptData } from "@/components/SaleReceipt";

const sale: ReceiptData = {
  txnNo: "SAL-MM", at: "2026-12-04T08:00:00.000Z", shopName: "မဟာရွှေ",
  lines: [{ name: "ဖုန်းကြိုး", quantity: 1, unitPrice: 1500 }],
  subtotal: 1500, discount: 0, total: 1500, paid: 1500, change: 0, credit: 0,
};

describe("RawBT image payload", () => {
  it("prints the roll at 576 dots, and scales any preview width onto that head", () => {
    expect(dotsForPaper()).toBe(DOTS_80MM);
    expect(DOTS_80MM).toBe(576);
    const text = buildTextReceipt(sale, WIDTH_80MM);
    expect(text.split("\n")[0].length).toBeLessThanOrEqual(WIDTH_80MM);
    const fitted = fitRaster(302, 800);
    expect(fitted.width).toBe(576);
    expect(fitted.height).toBe(Math.round(800 * 576 / 302));
    expect(fitted.width).not.toBe(384);
  });

  it("packs a black pixel as GS v 0 raster at normal size, and sets the head width", () => {
    const pixels = new Uint8Array(8);
    pixels[0] = 1;
    const raster = escposRaster(pixels, 8, 1);
    expect([...raster.slice(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0x30, 1, 0, 1, 0]);
    expect(raster[8]).toBe(0x80);
    const url = rawbtImageUrl(raster);
    const bytes = Buffer.from(url.slice("rawbt:base64,".length), "base64");
    expect([...bytes.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...printerSetup(8)]).toEqual([...bytes.slice(0, printerSetup(8).length)]);
    expect([...bytes.slice(printerSetup(8).length, printerSetup(8).length + 4)]).toEqual([0x1d, 0x76, 0x30, 0x30]);
    expect(bytes.subarray(0, 3)).not.toEqual(Buffer.from([0x1b, 0x74, 0xff]));
    const wide = printerSetup(DOTS_80MM);
    expect(wide[6]).toBe(0x1d);
    expect(wide[7]).toBe(0x57);
    expect(wide[8] + wide[9] * 256).toBe(576);
  });

  it("splits a tall picture into short strips so the head is not left with half a command", () => {
    const height = 30;
    const pixels = new Uint8Array(8 * height);
    const raster = escposRaster(pixels, 8, 1 * height);
    const heads: number[] = [];
    for (let i = 0; i < raster.length - 3; i++) {
      if (raster[i] === 0x1d && raster[i + 1] === 0x76 && raster[i + 2] === 0x30) heads.push(raster[i + 6] + raster[i + 7] * 256);
    }
    expect(heads).toEqual([24, 6]);
  });

  it("sends RawBT the picture when one was drawn, and the old text link only as a fallback", () => {
    const text = buildTextReceipt(sale, WIDTH_80MM);
    const pixels = new Uint8Array(DOTS_80MM);
    pixels[0] = 1;
    const raster = escposRaster(pixels, DOTS_80MM, 1);
    const image = rawbtHandoff(text, raster);
    const bytes = Buffer.from(image.slice("rawbt:base64,".length), "base64");
    expect(image.startsWith("rawbt:base64,")).toBe(true);
    const setup = printerSetup(DOTS_80MM).length;
    expect([...bytes.slice(setup, setup + 4)]).toEqual([0x1d, 0x76, 0x30, 0x30]);
    expect(bytes.subarray(2).toString("utf8")).not.toContain("ဖုန်းကြိုး");
    expect(rawbtHandoff(text, null)).toBe(rawbtUrl(text));
  });

  it("draws a 50mm label at 400 dots and feeds only the liner gap after it", () => {
    expect(dotsForWidthMm(50)).toBe(400);
    const raster = escposRaster(new Uint8Array(400 * 160), 400, 160);
    const bytes = Buffer.from(rawbtHandoff("", raster, 16).slice("rawbt:base64,".length), "base64");
    const setup = printerSetup(400);
    expect([...bytes.slice(0, setup.length)]).toEqual([...setup]);
    expect([...bytes.slice(-3)]).toEqual([0x1b, 0x4a, 16]);
  });

  it("turns dark canvas pixels into black and leaves white paper blank", () => {
    const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]);
    expect([...monoFromRgba(rgba, 2, 1)]).toEqual([1, 0]);
  });

  it("keeps the green, orange and yellow of a coloured word-mark, and leaves a light background blank", () => {
    const px = (r: number, g: number, b: number, a = 255) => [r, g, b, a];
    const rgba = new Uint8Array([
      ...px(24, 144, 104), // green မ, dark enough for a luminance cutoff
      ...px(240, 144, 24), // orange ဟာ, just under that cutoff before scaling
      ...px(232, 224, 32), // yellow ရွှေ, well above it
      ...px(247, 170, 80), // orange after it is scaled onto white paper
      ...px(243, 244, 246), // a light grey background
      ...px(0, 0, 0, 0),
    ]);
    expect([...monoFromRgba(rgba, 6, 1)]).toEqual([1, 1, 1, 1, 0, 0]);
  });
});
