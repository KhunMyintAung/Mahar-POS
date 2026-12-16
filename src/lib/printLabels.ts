"use client";

/** Barcode stickers for the YAEN APrinter M810 (80mm roll).
 *
 *  A computer, and a USB printer, use the usual print window. A phone uses the
 *  same path as a slip: Android RawBT gets a picture, an iPhone shares that
 *  picture. The M810's own text fonts are ASCII only, so Myanmar on a sticker
 *  has to be a picture too.
 */

import { cloudPrintActive, sendToCloudPrinter } from "@/lib/cloudPrintSend";
import { itemLabelsHtml, type StickerItem } from "@/lib/itemMaster";
import { sendSlipToPhone, thirdPartyPrintActive } from "@/lib/thirdPartyPrintSend";

export async function printStickers(
  items: readonly StickerItem[],
  options: { sizeId: string; copies: string | number; currency: string },
): Promise<void> {
  if (typeof window === "undefined" || items.length === 0) return;
  const html = itemLabelsHtml(items, { ...options, autoPrint: false });
  const title = "Labels";
  if (cloudPrintActive()) {
    await sendToCloudPrinter(title, html);
    return;
  }
  if (thirdPartyPrintActive()) {
    await sendSlipToPhone(title, { html });
    return;
  }
  const popup = window.open("", "_blank", "width=420,height=640");
  if (!popup) throw new Error("The browser blocked the print window. Allow pop-ups for this site and try again.");
  popup.document.open();
  popup.document.write(itemLabelsHtml(items, { ...options, autoPrint: true }));
  popup.document.close();
}
