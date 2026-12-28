"use client";

/** A picture of the slip the shop is looking at.
 *
 *  Phone printing used to send a separate column of text. That picture had no logo,
 *  its own wording, and a different width. This walks the preview (or the same HTML,
 *  once it has been laid out) and draws it at the 80mm head: 576 dots across.
 */

import { DOTS_80MM, dotsForWidthMm, escposRaster, fitRaster, monoFromRgba, monoRgba } from "@/lib/rawbtImage";
import { canvasFont, scriptRuns, textClusters, type FontChoice } from "@/lib/slipText";

export interface SlipBitmap {
  raster: Uint8Array;
  png: Blob | null;
  widthDots: number;
  heightDots: number;
}

export function findSlipPreview(kind: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const nodes = [...document.querySelectorAll<HTMLElement>(`[data-slip-preview="${kind}"]`)];
  return nodes.find((node) => node.getClientRects().length > 0) ?? nodes[0] ?? null;
}

function waitImages(root: ParentNode): Promise<void> {
  const imgs = [...root.querySelectorAll("img")];
  return Promise.all(imgs.map((img) => {
    // A cloned logo can say it is complete before the pixels are decoded.
    // decode() waits for the picture, so the shop logo is on the slip.
    if (img.complete && img.naturalWidth > 0) return Promise.resolve();
    if (typeof img.decode === "function") return img.decode().catch(() => undefined);
    return new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
    });
  })).then(() => undefined);
}

/** One text node can wrap. Each line of that wrap is its own rectangle.
 *  The walk is by syllable, not by UTF-16 unit: measuring "ာ" on its own used
 *  to end the line, and the vowel was then drawn apart from "ဟ". */
function stylesOf(el: Element): CSSStyleDeclaration {
  const view = el.ownerDocument.defaultView ?? window;
  return view.getComputedStyle(el);
}

function textLines(node: Text): { text: string; x: number; y: number; height: number }[] {
  const raw = node.data ?? "";
  if (!raw.trim()) return [];
  const clusters = textClusters(raw);
  const range = node.ownerDocument.createRange();
  const lines: { text: string; x: number; y: number; height: number }[] = [];
  const boxOf = (index: number) => {
    const cluster = clusters[index];
    range.setStart(node, cluster.start);
    range.setEnd(node, cluster.end);
    return range.getBoundingClientRect();
  };
  let i = 0;
  while (i < clusters.length) {
    if (clusters[i].text === "\n" || clusters[i].text === "\r") { i += 1; continue; }
    const first = boxOf(i);
    const lineTop = first.top;
    const lineHeight = Math.max(first.height, 1);
    let end = i + 1;
    while (end < clusters.length && clusters[end].text !== "\n" && clusters[end].text !== "\r") {
      const next = boxOf(end);
      // A stacked mark sits higher than the first letter. That is the same
      // line. A new line is one whose top has dropped by most of a line.
      if (next.height > 0 && next.top > lineTop + Math.max(lineHeight * 0.55, 3)) break;
      end += 1;
    }
    const start = clusters[i].start;
    const stop = clusters[end - 1].end;
    range.setStart(node, start);
    range.setEnd(node, stop);
    const rect = range.getBoundingClientRect();
    const text = raw.slice(start, stop);
    if (text.trim()) {
      if (rect.width === 0 && rect.height === 0 && lines.length > 0) lines[lines.length - 1].text += text;
      else lines.push({ text, x: rect.left, y: rect.top, height: rect.height || first.height });
    }
    i = end;
  }
  return lines;
}

/** Faces the page has already loaded for Myanmar, tried before the named ones. */
function loadedMyanmarFaces(doc: Document): string[] {
  const names: string[] = [];
  const push = (raw: string) => {
    const name = raw.trim().replace(/^['"]|['"]$/g, "");
    if (name && !names.includes(name)) names.push(name);
  };
  try {
    const view = doc.defaultView ?? window;
    push(view.getComputedStyle(doc.documentElement).getPropertyValue("--font-noto-myanmar"));
  } catch { /* the slip is not in a document with that variable */ }
  try {
    for (const face of document.fonts) {
      if (face.status === "loaded" && /myanmar/i.test(face.family)) push(face.family);
    }
  } catch { /* document.fonts is missing */ }
  return names;
}

function faceOf(cs: CSSStyleDeclaration): FontChoice {
  return { fontStyle: cs.fontStyle, fontWeight: cs.fontWeight, fontSize: cs.fontSize, fontFamily: cs.fontFamily };
}

function paintBorders(ctx: CanvasRenderingContext2D, rect: DOMRect, cs: CSSStyleDeclaration) {
  const sides = [
    ["top", rect.left, rect.top, rect.right, rect.top],
    ["right", rect.right, rect.top, rect.right, rect.bottom],
    ["bottom", rect.left, rect.bottom, rect.right, rect.bottom],
    ["left", rect.left, rect.top, rect.left, rect.bottom],
  ] as const;
  for (const [side, x1, y1, x2, y2] of sides) {
    const width = parseFloat(cs.getPropertyValue(`border-${side}-width`));
    const style = cs.getPropertyValue(`border-${side}-style`);
    if (!width || style === "none" || style === "hidden") continue;
    ctx.save();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = width;
    ctx.setLineDash(style === "dashed" ? [4, 3] : style === "dotted" ? [1, 2] : []);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }
}

/** An <img> from the label iframe belongs to that frame's window, so
 *  `instanceof HTMLImageElement` (this window's class) is false for it and
 *  the barcode bars were silently left out of the RawBT raster. Tag name
 *  works across frames. */
export function isPaintableImage(el: Element): el is HTMLImageElement {
  return el.tagName === "IMG" && (el as HTMLImageElement).naturalWidth > 0;
}

function paint(el: Element, ctx: CanvasRenderingContext2D) {
  const cs = stylesOf(el);
  if (cs.display === "none" || cs.visibility === "hidden") return;
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    const bg = cs.backgroundColor;
    if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") {
      ctx.fillStyle = bg;
      ctx.fillRect(rect.left, rect.top, rect.width, rect.height);
    }
    if (isPaintableImage(el)) {
      try { ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height); } catch { /* a broken image stays blank */ }
    }
    paintBorders(ctx, rect, cs);
  }
  const loaded = loadedMyanmarFaces(el.ownerDocument);
  for (const child of el.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE) continue;
    const parentStyle = stylesOf(el);
    const face = faceOf(parentStyle);
    ctx.save();
    ctx.fillStyle = parentStyle.color || "#000";
    ctx.textBaseline = "top";
    for (const line of textLines(child as Text)) {
      let x = line.x;
      for (const run of scriptRuns(line.text)) {
        ctx.font = canvasFont(run.script, face, loaded);
        ctx.fillText(run.text, x, line.y);
        x += ctx.measureText(run.text).width;
      }
    }
    ctx.restore();
  }
  for (const child of el.children) {
    if (child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
    paint(child, ctx);
  }
}

function inkCount(pixels: Uint8Array): number {
  let ink = 0;
  for (const bit of pixels) ink += bit;
  return ink;
}

async function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

/** Draw an element that is already in a document and has been laid out. */
async function drawLaidOut(target: HTMLElement, dots = DOTS_80MM): Promise<SlipBitmap | null> {
  await waitImages(target);
  try { await (target.ownerDocument.defaultView ?? window).document.fonts.ready; } catch { /* draw with the face already loaded */ }
  const root = target.getBoundingClientRect();
  if (root.width < 2 || root.height < 2) return null;
  const fitted = fitRaster(root.width, root.height, dots);
  const canvas = document.createElement("canvas");
  canvas.width = fitted.width;
  canvas.height = fitted.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = fitted.width / root.width;
  // No smoothing: a barcode module is ~2 dots wide, and smoothing greys it
  // past the 1-bit cutoff so the bars vanish on paper.
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(scale, 0, 0, scale, -root.left * scale, -root.top * scale);
  paint(target, ctx);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const mono = monoFromRgba(image.data, canvas.width, canvas.height);
  if (inkCount(mono) < 20) return null;
  // The shared picture is the same 1-bit page RawBT is sent. A colour PNG would
  // be thresholded again by the printer app, and the yellow of the logo would go.
  ctx.putImageData(new ImageData(monoRgba(mono, canvas.width, canvas.height), canvas.width, canvas.height), 0, 0);
  const raster = escposRaster(mono, canvas.width, canvas.height);
  const png = await canvasBlob(canvas);
  return { raster, png, widthDots: canvas.width, heightDots: canvas.height };
}

/** Draw one laid-out element at 576 dots wide. Null when it has no ink (nothing to print).
 *  The node is copied first, so closing the preview does not take the picture with it.
 *  The copy stays in this document, so the preview's classes still match. */
export async function snapshotSlip(node: HTMLElement): Promise<SlipBitmap | null> {
  if (typeof document === "undefined") return null;
  const host = document.createElement("div");
  host.setAttribute("data-slip-measure", "");
  host.style.cssText = "position:fixed;left:-200vw;top:0;width:80mm;background:#fff;color:#111;pointer-events:none;";
  const target = node.cloneNode(true) as HTMLElement;
  target.style.display = "block";
  target.style.width = "70mm";
  target.style.margin = "0 auto";
  target.style.maxWidth = "none";
  target.style.background = "#fff";
  target.style.color = "#111";
  host.appendChild(target);
  document.body.appendChild(host);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  try {
    return await drawLaidOut(target);
  } finally {
    host.remove();
  }
}

/** Lay a slip page out at 80mm and photograph it. Scripts in the page are not run.
 *  A label passes its own width: the page is laid out at that width and drawn at
 *  8 dots per mm, so a 50x20 label is a 400x160 picture, not an 80mm slip. */
export async function snapshotHtml(html: string, options?: { widthMm?: number }): Promise<SlipBitmap | null> {
  if (typeof document === "undefined") return null;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-200vw;top:0;width:${options?.widthMm ?? 80}mm;height:1200px;border:0;background:#fff;`;
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc) return null;
    const safe = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "");
    doc.open();
    doc.write(safe);
    doc.close();
    if (doc.body) {
      doc.body.style.margin = "0";
      doc.body.style.background = "#fff";
      doc.body.style.color = "#111";
      doc.body.style.width = options?.widthMm ? `${options.widthMm}mm` : "70mm";
      doc.body.style.margin = options?.widthMm ? "0" : "0 auto";
    }
    await waitImages(doc);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // The frame grows with the slip so the bottom is on the page before it is drawn.
    if (doc.body) frame.style.height = `${Math.max(doc.body.scrollHeight, 1)}px`;
    // Painted in the frame, so the slip's own <style> still applies. Moving the
    // body into the app page would drop that style and the picture would not match.
    return doc.body ? await drawLaidOut(doc.body, options?.widthMm ? dotsForWidthMm(options.widthMm) : DOTS_80MM) : null;
  } finally {
    frame.remove();
  }
}
