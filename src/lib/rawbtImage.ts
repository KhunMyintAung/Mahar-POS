/** RawBT image payload for a thermal printer that cannot draw Myanmar as text.
 *
 *  The APrinter M810 SDK prints text with POS_S_TextOut in two ASCII fonts only
 *  (standard 12×24 and compressed 9×17). Myanmar sent as Unicode comes out wrong.
 *  POS_PrintPicture is how that printer draws anything else. RawBT is given the same
 *  idea as ESC/POS raster bytes (GS v 0): a bitmap of the slip, not the characters.
 *
 *  The roll is 80mm, 576 dots, the width the SDK names for a 3-inch head. The bitmap
 *  is that wide so the head prints the full slip, not a 384-dot (58mm) strip.
 */

import { rawbtUrl } from "@/lib/thermalReceipt";

/** Dots across the 80mm roll. The M810 SDK's maximum for a 3-inch printer. */
export const DOTS_80MM = 576;

export function dotsForPaper(): number {
  return DOTS_80MM;
}

/** Dots across a label of this width. The head is 203dpi, 8 dots per mm, so a
 *  50mm label is a 400-dot picture, left aligned on the roll the guides hold. */
export function dotsForWidthMm(widthMm: number): number {
  return Math.max(8, Math.round(widthMm * 8 / 8) * 8);
}

/** Scale a laid-out slip so the printer head is full. Width is always 576 dots. */
export function fitRaster(cssWidth: number, cssHeight: number, dots = DOTS_80MM): { width: number; height: number } {
  if (!(cssWidth > 0) || !(cssHeight > 0)) throw new Error("Slip has no size");
  return { width: dots, height: Math.max(1, Math.round((cssHeight * dots) / cssWidth)) };
}

/** ESC @, left margin 0, print-area width, left align, line spacing 0.
 *  Without the area width the M810 keeps a narrow head and the right side of a
 *  576-dot picture never reaches the paper. */
export function printerSetup(widthDots: number): Uint8Array {
  return Uint8Array.from([
    0x1b, 0x40,
    0x1d, 0x4c, 0x00, 0x00,
    0x1d, 0x57, widthDots & 0xff, (widthDots >> 8) & 0xff,
    0x1b, 0x61, 0x00,
    0x1b, 0x33, 0x00,
  ]);
}

/** 1 = black, 0 = white, row-major. Width must be a multiple of 8. */
export function escposRaster(pixels: Uint8Array, widthDots: number, heightDots: number): Uint8Array {
  if (widthDots <= 0 || widthDots % 8 !== 0 || heightDots <= 0) {
    throw new Error("Raster width must be a positive multiple of 8 dots");
  }
  if (pixels.length < widthDots * heightDots) {
    throw new Error("Raster is shorter than its width and height");
  }
  const widthBytes = widthDots / 8;
  // Short strips: a Bluetooth buffer that is handed one tall GS v 0 drops the rest,
  // and the paper then shows only the top of the slip.
  const stripLines = 24;
  const parts: number[] = [];
  for (let y0 = 0; y0 < heightDots; y0 += stripLines) {
    const rows = Math.min(stripLines, heightDots - y0);
    // GS v 0 m xL xH yL yH. m = 48 ('0'), normal size. Some heads treat m = 0 as
    // double width and then only the left half of the picture lands on the roll.
    parts.push(
      0x1d, 0x76, 0x30, 0x30,
      widthBytes & 0xff, (widthBytes >> 8) & 0xff,
      rows & 0xff, (rows >> 8) & 0xff,
    );
    for (let y = 0; y < rows; y++) {
      const row = (y0 + y) * widthDots;
      for (let x = 0; x < widthBytes; x++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          if (pixels[row + x * 8 + bit]) byte |= 0x80 >> bit;
        }
        parts.push(byte);
      }
    }
  }
  return Uint8Array.from(parts);
}

/** Canvas pixels to the 1-bit rows a thermal head prints.
 *
 *  Dark ink is black. A real colour is black too. The Mahar Shwe word-mark is green,
 *  orange and yellow on a clear ground. After the slip is scaled onto white paper the
 *  orange sits just above a luminance cutoff and the yellow is far above it, so only
 *  the green မ reached the paper. Neutral greys are unchanged: a light background
 *  stays paper, and black text stays ink.
 */
export function monoFromRgba(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const alpha = rgba[o + 3] ?? 255;
    if (alpha < 128) continue;
    const r = rgba[o] ?? 255;
    const g = rgba[o + 1] ?? 255;
    const b = rgba[o + 2] ?? 255;
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum < 160 || (chroma >= 40 && lum < 245)) out[i] = 1;
  }
  return out;
}

/** The same 1-bit picture as opaque black on white, for the PNG a phone shares. */
export function monoRgba(mono: Uint8Array, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const v = mono[i] ? 0 : 255;
    const o = i * 4;
    data[o] = v;
    data[o + 1] = v;
    data[o + 2] = v;
    data[o + 3] = 255;
  }
  return data;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Width in dots claimed by the first GS v 0 in a raster, else the 80mm head. */
export function rasterWidthDots(raster: Uint8Array): number {
  for (let i = 0; i + 6 < raster.length; i++) {
    if (raster[i] === 0x1d && raster[i + 1] === 0x76 && raster[i + 2] === 0x30) {
      return (raster[i + 4] + raster[i + 5] * 256) * 8;
    }
  }
  return DOTS_80MM;
}

/** The rawbt: link for a raster. The head is set to the picture's width, then the
 *  picture, then a short feed. There is no ESC t 255 text selector: the bytes are a picture. */
export function rawbtImageUrl(raster: Uint8Array, widthDots = rasterWidthDots(raster), feedDots?: number): string {
  const setup = printerSetup(widthDots);
  // A slip feeds a few lines to tear off. A label feeds only its liner gap, so
  // the next job starts at the top of the next label, not part way down it.
  const feed = feedDots === undefined
    ? new Uint8Array([0x1b, 0x64, 0x03])
    : new Uint8Array([0x1b, 0x4a, Math.max(0, Math.min(255, Math.round(feedDots)))]);
  const all = new Uint8Array(setup.length + raster.length + feed.length);
  all.set(setup, 0);
  all.set(raster, setup.length);
  all.set(feed, setup.length + raster.length);
  return `rawbt:base64,${bytesToBase64(all)}`;
}

/** What RawBT is handed. A raster when one was drawn; the old text link only when it was not. */
export function rawbtHandoff(text: string, raster: Uint8Array | null, feedDots?: number): string {
  if (raster && raster.byteLength > 0) return rawbtImageUrl(raster, rasterWidthDots(raster), feedDots);
  return rawbtUrl(text);
}

/** Draw the slip with a font that has Myanmar, then pack it as a raster.
 *  Returns null where there is no canvas (tests, and a browser that cannot draw). */
export function renderSlipRaster(text: string, widthDots: number): Uint8Array | null {
  if (typeof document === "undefined" || widthDots % 8 !== 0) return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const pad = 8;
  const fontPx = widthDots >= DOTS_80MM ? 22 : 18;
  const lineH = Math.round(fontPx * 1.35);
  const lines = text.replace(/\s+$/, "").split("\n");
  const height = pad * 2 + Math.max(1, lines.length) * lineH;
  canvas.width = widthDots;
  canvas.height = height;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, widthDots, height);
  ctx.fillStyle = "#000000";
  ctx.textBaseline = "top";
  const font = `${fontPx}px "Noto Sans Myanmar", "Myanmar Text", Pyidaungsu, "Noto Sans Thai", Arial, sans-serif`;
  ctx.font = font;
  const maxW = widthDots - pad * 2;
  lines.forEach((line, index) => {
    ctx.font = font;
    ctx.fillText(line.length ? line : " ", pad, pad + index * lineH, maxW);
  });
  const image = ctx.getImageData(0, 0, widthDots, height);
  return escposRaster(monoFromRgba(image.data, widthDots, height), widthDots, height);
}
