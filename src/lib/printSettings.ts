"use client";

/** Receipt rolls are 80mm. Invoices and quotations may use an A5 sheet instead
 *  (see documentPaper.ts). There is no 58mm roll: an old `mahar.paperWidth` value is
 *  dropped so a device cannot keep laying the slip out at 58mm.
 *
 *  The roll is 80mm but the M810/Aprinter printable head is about 72mm, and even that
 *  clipped the shop name at the sides, so the slip is drawn 70mm wide (68mm of content
 *  inside 1mm padding) and centred on the roll: 5mm of blank paper at each side. Cloud Print stores the
 *  HTML the browser built; it does not keep a paper width of its own.
 */

const LEGACY_WIDTH_KEY = "mahar.paperWidth";

/** The paper roll. */
export const ROLL_MM = 80;

/** Printable width of an 80mm thermal head (M810/Aprinter): about 72mm. */
export const PRINTABLE_MM = 72;

/** Slip layout width: inside the printable area with a safe margin at each side,
 *  centred on the 80mm roll. Content sits inside 1mm padding, so 68mm of text. */
export const SLIP_LAYOUT_MM = 70;

/** Drop a stored 58mm or 80mm choice. The roll is always 80mm. */
export function forgetLegacyPaperWidth() {
  try {
    window.localStorage.removeItem(LEGACY_WIDTH_KEY);
  } catch {
    // A private window has nothing stored.
  }
}

/** Printable width the slip is laid out at. */
export function printableMm(): number {
  return PRINTABLE_MM;
}

/** No zoom. The slip is drawn at the printable width. */
export function slipZoom(): number {
  return 1;
}

/** Page is the full 80mm roll with no margin; the 70mm slip centres itself in it,
 *  leaving ~5mm at each side blank instead of clipped. */
export function pageCss(): string {
  return "@page{size:80mm auto;margin:0}";
}
