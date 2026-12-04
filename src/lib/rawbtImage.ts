/** RawBT image payload for a thermal printer that cannot draw Myanmar as text.
 *
 *  The APrinter M810 SDK prints text with POS_S_TextOut in two ASCII fonts only
 *  (standard 12×24 and compressed 9×17). Myanmar sent as Unicode comes out wrong.
 *  POS_PrintPicture is how that printer draws anything else. RawBT is given the same
 *  idea as ESC/POS raster bytes (GS v 0): a bitmap of the slip, not the characters.
 *
 *  58mm is 384 dots and 80mm is 576, the widths that SDK names. The text slip's
 *  character columns (32 and 48) stay as they are; this is the dot width of the image.
 */

import { rawbtUrl } from "@/lib/thermalReceipt";

/** Dots across a 58mm roll. The M810 SDK's maximum for a 2-inch printer. */
export const DOTS_58MM = 384;
/** Dots across an 80mm roll. The M810 SDK's maximum for a 3-inch printer. */
export const DOTS_80MM = 576;

export function dotsForPaper(paper: 58 | 80): number {
  return paper === 80 ? DOTS_80MM : DOTS_58MM;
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
  const stripLines = 200;
  const parts: number[] = [];
  for (let y0 = 0; y0 < heightDots; y0 += stripLines) {
    const rows = Math.min(stripLines, heightDots - y0);
    // GS v 0 m xL xH yL yH — m = 0, normal size, one dot per pixel.
    parts.push(
      0x1d, 0x76, 0x30, 0x00,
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

/** Canvas pixels to the 1-bit rows a thermal head prints. Dark ink is black. */
export function monoFromRgba(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const alpha = rgba[o + 3] ?? 255;
    if (alpha < 128) continue;
    const lum = (rgba[o] ?? 255) * 0.299 + (rgba[o + 1] ?? 255) * 0.587 + (rgba[o + 2] ?? 255) * 0.114;
    if (lum < 160) out[i] = 1;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The rawbt: link for a raster. ESC @ resets the printer; a short feed clears the tear bar.
 *  There is no ESC t 255 text selector: the bytes are a picture, not characters. */
export function rawbtImageUrl(raster: Uint8Array): string {
  const init = new Uint8Array([0x1b, 0x40]);
  const feed = new Uint8Array([0x1b, 0x64, 0x03]);
  const all = new Uint8Array(init.length + raster.length + feed.length);
  all.set(init, 0);
  all.set(raster, init.length);
  all.set(feed, init.length + raster.length);
  return `rawbt:base64,${bytesToBase64(all)}`;
}

/** What RawBT is handed. A raster when one was drawn; the old text link only when it was not. */
export function rawbtHandoff(text: string, raster: Uint8Array | null): string {
  if (raster && raster.byteLength > 0) return rawbtImageUrl(raster);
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
