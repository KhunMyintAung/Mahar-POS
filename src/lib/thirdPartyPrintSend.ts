"use client";

/** The phone's side of the third-party print app (see lib/thirdPartyPrint.ts).
 *
 *  Print asks this only when the shop is a phone shop, the setting is on, and Cloud Print
 *  is not taking the slip. The call itself just hands over text: a rawbt: link, or the
 *  share sheet. Both have to run in the click, before any wait, or the browser drops them.
 */

import { cloudPrintActive } from "@/lib/cloudPrintSend";
import { rawbtUrl } from "@/lib/thermalReceipt";
import {
  DEFAULT_THIRD_PARTY_PRINT, effectiveThirdPartyPrint, parseThirdPartyPrint,
  shouldSendToPrintApp, type ThirdPartyApp, type ThirdPartyPrintSetting,
} from "@/lib/thirdPartyPrint";

export const PRINT_APP_EVENT = "mahar:print-app";
export type PrintAppNotice = { ok: boolean; message: string };

let setting: ThirdPartyPrintSetting = DEFAULT_THIRD_PARTY_PRINT;
let phoneShop = false;

/** From the signed-in shop, and again when Printing saves the choice. */
export function setThirdPartyPrintState(next: unknown, isPhoneShop: boolean) {
  setting = parseThirdPartyPrint(next);
  phoneShop = isPhoneShop;
}

export function thirdPartyPrintActive(): boolean {
  return shouldSendToPrintApp(setting, phoneShop, cloudPrintActive());
}

function notify(detail: PrintAppNotice) {
  window.dispatchEvent(new CustomEvent<PrintAppNotice>(PRINT_APP_EVENT, { detail }));
}

function openRawbt(text: string) {
  const link = document.createElement("a");
  link.href = rawbtUrl(text);
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** Hand one slip to the print app. `app` overrides the saved choice, for the test button. */
export async function sendToPrintApp(title: string, text: string, app?: ThirdPartyApp): Promise<boolean> {
  const chosen = app ?? effectiveThirdPartyPrint(setting, phoneShop).app;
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
