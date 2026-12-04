"use client";

/** Receipt rolls are 80mm. Invoices and quotations may use an A5 sheet instead
 *  (see documentPaper.ts). There is no 58mm roll: an old `mahar.paperWidth` value is
 *  dropped so a device cannot keep laying the slip out at 58mm.
 *
 *  The slip is drawn at 80mm. It is not a 58mm design scaled up. Cloud Print stores the
 *  HTML the browser built; it does not keep a paper width of its own.
 */

const LEGACY_WIDTH_KEY = "mahar.paperWidth";

/** The roll every receipt, voucher, pay slip and warranty card is laid out for. */
export const ROLL_MM = 80;

/** Same width, under the name the print frame already uses. */
export const SLIP_LAYOUT_MM = ROLL_MM;

/** Drop a stored 58mm or 80mm choice. The roll is always 80mm. */
export function forgetLegacyPaperWidth() {
  try {
    window.localStorage.removeItem(LEGACY_WIDTH_KEY);
  } catch {
    // A private window has nothing stored.
  }
}

export function getPaperWidth(): typeof ROLL_MM {
  forgetLegacyPaperWidth();
  return ROLL_MM;
}

/** The roll the slip comes out on. Cloud Print uses the same 80mm counter roll. */
export function targetPaperWidth(): typeof ROLL_MM {
  forgetLegacyPaperWidth();
  return ROLL_MM;
}

/** The slip fills the roll. It is not inset as a scaled 58mm page. */
export function printableMm(): number {
  return ROLL_MM;
}

/** No zoom. The slip is already drawn at the roll width. */
export function slipZoom(): number {
  return 1;
}

/** 80mm roll, no extra page margin. A named size with a margin used to leave the slip
 *  sitting in the middle of the paper at the old 58mm design width. */
export function pageCss(): string {
  return "@page{size:80mm auto;margin:0}";
}
