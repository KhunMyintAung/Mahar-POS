"use client";

/** A picture of the slip the shop is looking at.
 *
 *  Phone printing used to send a separate column of text. That picture had no logo,
 *  its own wording, and a different width. This walks the preview (or the same HTML,
 *  once it has been laid out) and draws it at the 80mm head: 576 dots across.
 */

import { DOTS_80MM, escposRaster, fitRaster, monoFromRgba } from "@/lib/rawbtImage";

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
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
    });
  })).then(() => undefined);
}

/** One text node can wrap. Each line of that wrap is its own rectangle. */
function stylesOf(el: Element): CSSStyleDeclaration {
  const view = el.ownerDocument.defaultView ?? window;
  return view.getComputedStyle(el);
}

function textLines(node: Text): { text: string; x: number; y: number; height: number }[] {
  const raw = node.data ?? "";
  if (!raw.trim()) return [];
  const range = node.ownerDocument.createRange();
  const lines: { text: string; x: number; y: number; height: number }[] = [];
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "\n") { i += 1; continue; }
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const first = range.getBoundingClientRect();
    if (first.width === 0 && first.height === 0) { i += 1; continue; }
    let end = i + 1;
    while (end < raw.length && raw[end] !== "\n") {
      range.setEnd(node, end + 1);
      const next = range.getBoundingClientRect();
      if (Math.abs(next.top - first.top) > 1) break;
      end += 1;
    }
    range.setStart(node, i);
    range.setEnd(node, end);
    const rect = range.getBoundingClientRect();
    const text = raw.slice(i, end).replace(/\s+/g, " ");
    if (text.trim()) lines.push({ text, x: rect.left, y: rect.top, height: rect.height || first.height });
    i = end;
  }
  return lines;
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
    if (el instanceof HTMLImageElement && el.naturalWidth > 0) {
      try { ctx.drawImage(el, rect.left, rect.top, rect.width, rect.height); } catch { /* a broken image stays blank */ }
    }
    paintBorders(ctx, rect, cs);
  }
  for (const child of el.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE) continue;
    const parentStyle = stylesOf(el);
    ctx.save();
    ctx.fillStyle = parentStyle.color || "#000";
    ctx.font = parentStyle.font;
    ctx.textBaseline = "top";
    for (const line of textLines(child as Text)) {
      ctx.fillText(line.text, line.x, line.y);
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
async function drawLaidOut(target: HTMLElement): Promise<SlipBitmap | null> {
  await waitImages(target);
  try { await (target.ownerDocument.defaultView ?? window).document.fonts.ready; } catch { /* draw with the face already loaded */ }
  const root = target.getBoundingClientRect();
  if (root.width < 2 || root.height < 2) return null;
  const fitted = fitRaster(root.width, root.height, DOTS_80MM);
  const canvas = document.createElement("canvas");
  canvas.width = fitted.width;
  canvas.height = fitted.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = fitted.width / root.width;
  ctx.setTransform(scale, 0, 0, scale, -root.left * scale, -root.top * scale);
  paint(target, ctx);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const mono = monoFromRgba(image.data, canvas.width, canvas.height);
  if (inkCount(mono) < 20) return null;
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
  target.style.width = "80mm";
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

/** Lay a slip page out at 80mm and photograph it. Scripts in the page are not run. */
export async function snapshotHtml(html: string): Promise<SlipBitmap | null> {
  if (typeof document === "undefined") return null;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-200vw;top:0;width:80mm;height:1200px;border:0;background:#fff;";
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
      doc.body.style.width = "80mm";
    }
    await waitImages(doc);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // The frame grows with the slip so the bottom is on the page before it is drawn.
    if (doc.body) frame.style.height = `${Math.max(doc.body.scrollHeight, 1)}px`;
    // Painted in the frame, so the slip's own <style> still applies. Moving the
    // body into the app page would drop that style and the picture would not match.
    return doc.body ? await drawLaidOut(doc.body) : null;
  } finally {
    frame.remove();
  }
}
