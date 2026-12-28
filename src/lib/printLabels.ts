"use client";

/** Barcode stickers for the YAEN APrinter M810 label rolls.
 *
 *  The page is one label at its exact size (50x20mm and the rest), never an
 *  80mm slip page: that printed shifted right, clipped, and split across two
 *  labels. A computer and a USB printer use the print window at that page
 *  size. A phone uses the same path as a slip: Android RawBT gets a picture
 *  drawn at the label's own width (400 dots for 50mm) with the liner gap
 *  between copies, an iPhone shares that picture. The M810's own text fonts
 *  are ASCII only, so Myanmar on a sticker has to be a picture too.
 */

import { cloudPrintActive, sendToCloudPrinter } from "@/lib/cloudPrintSend";
import { itemLabelsHtml, labelCalibration, labelSizeOf, type LabelCalibration, type StickerItem } from "@/lib/itemMaster";
import { sendSlipToPhone, thirdPartyPrintActive } from "@/lib/thirdPartyPrintSend";

/** Liner gap between labels on the roll, in mm, until the shop calibrates it. */
export const LABEL_GAP_MM = 2;

const CALIBRATION_KEY = "mahar-label-calibration";

/** The shop's saved label calibration (gap + offset mm) on this device. */
export function loadLabelCalibration(): LabelCalibration {
  if (typeof window === "undefined") return labelCalibration(null);
  try {
    return labelCalibration(JSON.parse(window.localStorage.getItem(CALIBRATION_KEY) ?? "null"));
  } catch {
    return labelCalibration(null);
  }
}

export function saveLabelCalibration(calibration: LabelCalibration): LabelCalibration {
  const clean = labelCalibration(calibration);
  if (typeof window === "undefined") return clean;
  try { window.localStorage.setItem(CALIBRATION_KEY, JSON.stringify(clean)); } catch { /* private mode */ }
  return clean;
}

export async function printStickers(
  items: readonly StickerItem[],
  options: { sizeId: string; copies: string | number; currency: string; calibration?: LabelCalibration },
): Promise<void> {
  if (typeof window === "undefined" || items.length === 0) return;
  const size = labelSizeOf(options.sizeId);
  const calibration = options.calibration ? saveLabelCalibration(options.calibration) : loadLabelCalibration();
  const html = itemLabelsHtml(items, { ...options, autoPrint: false, offsetMm: calibration.offsetMm });
  const title = "Labels";
  if (cloudPrintActive()) {
    await sendToCloudPrinter(title, html);
    return;
  }
  if (thirdPartyPrintActive()) {
    // One continuous picture: copies are spaced by the liner gap and the feed
    // after is that gap only, so each copy lands on its own label.
    const rasterHtml = itemLabelsHtml(items, { ...options, autoPrint: false, gapMm: calibration.gapMm, offsetMm: calibration.offsetMm });
    await sendSlipToPhone(title, { html: rasterHtml, widthMm: size.widthMm, feedDots: Math.round(calibration.gapMm * 8) });
    return;
  }
  const popup = window.open("", "_blank", "width=420,height=640");
  if (!popup) throw new Error("The browser blocked the print window. Allow pop-ups for this site and try again.");
  popup.document.open();
  popup.document.write(itemLabelsHtml(items, { ...options, autoPrint: true, offsetMm: calibration.offsetMm }));
  popup.document.close();
}
