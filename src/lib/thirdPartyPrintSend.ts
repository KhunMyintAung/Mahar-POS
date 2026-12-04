"use client";

/** The phone's side of the third-party print app (see lib/thirdPartyPrint.ts).
 *
 *  Print asks this only on a phone, when the shop has turned it on, and Cloud Print is
 *  not taking the slip. A computer never asks. The call itself just hands over text: a
 *  rawbt: link, or the share sheet. Both have to run in the click, before any wait, or
 *  the browser drops them. RawBT receives a bitmap of the slip. Share still sends the text.
 */

import { cloudPrintActive, isPhoneDevice } from "@/lib/cloudPrintSend";
import { deviceTextColumns, WIDTH_80MM } from "@/lib/thermalReceipt";
import { DOTS_58MM, DOTS_80MM, rawbtHandoff, renderSlipRaster } from "@/lib/rawbtImage";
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

function notify(detail: PrintAppNotice) {
  window.dispatchEvent(new CustomEvent<PrintAppNotice>(PRINT_APP_EVENT, { detail }));
}

function openRawbt(text: string) {
  // The M810 draws Myanmar from a picture, not from Unicode text. The dot width follows
  // this device's paper (mahar.paperWidth): 576 on 80mm, 384 on 58mm.
  const dots = deviceTextColumns() === WIDTH_80MM ? DOTS_80MM : DOTS_58MM;
  const link = document.createElement("a");
  link.href = rawbtHandoff(text, renderSlipRaster(text, dots));
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** Hand one slip to the print app. `app` overrides the saved choice, for the test button. */
export async function sendToPrintApp(title: string, text: string, app?: ThirdPartyApp): Promise<boolean> {
  const chosen = app ?? setting.app;
  if (chosen === "share" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text });
      notify({ ok: true, message: "Sent to the print app" });
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return true;
    }
  }
  try {
    openRawbt(text);
    notify({
      ok: true,
      message: chosen === "share"
        ? "Share isn't available on this device, so the slip was sent to RawBT."
        : "Sent to the print app",
    });
    return true;
  } catch {
    notify({ ok: false, message: "Could not open the print app. Install RawBT, or choose Share." });
    return false;
  }
}
