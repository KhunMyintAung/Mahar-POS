"use client";

/** The phone's side of the third-party print app (see lib/thirdPartyPrint.ts).
 *
 *  Print asks this only on a phone, when the shop has turned it on, and Cloud Print is
 *  not taking the slip. What is handed over is a picture of the slip the shop sees in
 *  the preview: the logo, the language on screen, and the 80mm layout. It is not a
 *  separate column of text.
 *
 *  Android RawBT receives that picture as ESC/POS raster bytes (the M810's text fonts
 *  are ASCII only). An iPhone cannot open RawBT or a Bluetooth socket from Safari, so
 *  the same picture is shared for a Bluetooth printer app to print.
 */

import { cloudPrintActive, isPhoneDevice } from "@/lib/cloudPrintSend";
import { DOTS_80MM, rawbtHandoff, renderSlipRaster } from "@/lib/rawbtImage";
import { snapshotHtml, snapshotSlip, type SlipBitmap } from "@/lib/slipSnapshot";
import {
  DEFAULT_THIRD_PARTY_PRINT, parseThirdPartyPrint, selectPrintPath,
  type ThirdPartyApp, type ThirdPartyPrintSetting,
} from "@/lib/thirdPartyPrint";

export const PRINT_APP_EVENT = "mahar:print-app";
export type PrintAppNotice = { ok: boolean; message: string };

let setting: ThirdPartyPrintSetting = DEFAULT_THIRD_PARTY_PRINT;

/** From the signed-in shop, and again when Printing saves the choice. Any shop may set it. */
export function setThirdPartyPrintState(next: unknown) {
  setting = parseThirdPartyPrint(next);
}

/** True only when this Print should leave the browser and go to RawBT or Share. */
export function thirdPartyPrintActive(): boolean {
  return selectPrintPath({
    enabled: setting.enabled,
    phone: isPhoneDevice(),
    cloudPrint: cloudPrintActive(),
  }) === "print-app";
}

export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1;
}

/** iPhone, and Android Share, hand over the picture. Android RawBT gets the raster bytes. */
export function phoneDelivery(input: { ios: boolean; app: ThirdPartyApp }): "image-share" | "rawbt-image" {
  if (input.ios || input.app === "share") return "image-share";
  return "rawbt-image";
}

function notify(detail: PrintAppNotice) {
  window.dispatchEvent(new CustomEvent<PrintAppNotice>(PRINT_APP_EVENT, { detail }));
}

function openRawbt(raster: Uint8Array) {
  const link = document.createElement("a");
  link.href = rawbtHandoff("", raster);
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function pictureOf(source: { node?: HTMLElement | null; html?: string; text?: string }): Promise<SlipBitmap | null> {
  if (source.node) {
    const shot = await snapshotSlip(source.node);
    if (shot) return shot;
  }
  if (source.html) {
    const shot = await snapshotHtml(source.html);
    if (shot) return shot;
  }
  if (source.text) {
    const raster = renderSlipRaster(source.text, DOTS_80MM);
    if (raster && raster.byteLength > 0) return { raster, png: null, widthDots: DOTS_80MM, heightDots: 0 };
  }
  return null;
}

const IOS_HINT = "The slip picture was shared. Open it in a Bluetooth printer app and print the picture to the M810. An iPhone cannot connect to the printer from the browser.";

/** Hand the preview (or the same slip page) to the phone. `app` overrides the saved choice. */
export async function sendSlipToPhone(
  title: string,
  source: { node?: HTMLElement | null; html?: string; text?: string },
  app?: ThirdPartyApp,
): Promise<boolean> {
  const chosen = app ?? setting.app;
  const ios = isIosDevice();
  const shot = await pictureOf(source);
  if (!shot) {
    notify({ ok: false, message: ios
      ? "Could not draw the slip. On an iPhone, print again after the preview has loaded."
      : "Could not open the print app. Install RawBT, or choose Share." });
    return false;
  }
  if (phoneDelivery({ ios, app: chosen }) === "image-share") {
    if (shot.png && typeof navigator.share === "function") {
      const file = new File([shot.png], "mahar-slip.png", { type: "image/png" });
      try {
        const can = typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });
        if (can) {
          await navigator.share({ title, files: [file] });
          notify({ ok: true, message: ios ? IOS_HINT : "Sent to the print app" });
          return true;
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return true;
      }
    }
    notify({
      ok: false,
      message: ios
        ? "Could not open the share sheet. Install a Bluetooth printer app that prints pictures, then press Print again."
        : "Could not open the share sheet. Choose RawBT, or try Print again.",
    });
    return false;
  }
  try {
    openRawbt(shot.raster);
    notify({ ok: true, message: "Sent to the print app" });
    return true;
  } catch {
    notify({ ok: false, message: "Could not open the print app. Install RawBT, or choose Share." });
    return false;
  }
}

/** Older callers that only have text. The picture is drawn from that text when no preview was passed. */
export async function sendToPrintApp(title: string, text: string, app?: ThirdPartyApp): Promise<boolean> {
  return sendSlipToPhone(title, { text }, app);
}
