/** A phone shop's slips on a Bluetooth printer, through an app the phone already has.
 *
 *  Mahar Mini POS on Android is a Trusted Web Activity: the site runs in a Chrome window,
 *  not in a native printer SDK. The page cannot open a Bluetooth socket itself. What it
 *  can do, from the Print button, is hand the slip to an app that can:
 *
 *  - RawBT (and other apps that register the rawbt: link) receives the slip as text.
 *    The usual free app in Myanmar phone shops. Pair the printer in that app once.
 *  - Share opens Android's share sheet, so any ESC/POS or Bluetooth print app the
 *    phone offers can take the same text. No vendor is hard-wired, and nothing is paid
 *    for inside this app.
 *
 *  The choice is a shop setting (third_party_print), shown for a phone shop. A mini mart
 *  keeps the browser print dialog. When Cloud Print is on for this phone, the slip still
 *  goes to the counter printer; this path is the phone's own printer.
 */

export const THIRD_PARTY_PRINT_KEY = "third_party_print";

export type ThirdPartyApp = "rawbt" | "share";

export interface ThirdPartyPrintSetting {
  enabled: boolean;
  app: ThirdPartyApp;
}

export const DEFAULT_THIRD_PARTY_PRINT: ThirdPartyPrintSetting = { enabled: false, app: "rawbt" };

export function parseThirdPartyPrint(raw: unknown): ThirdPartyPrintSetting {
  const value = raw && typeof raw === "object" ? raw as { enabled?: unknown; app?: unknown } : {};
  return {
    enabled: value.enabled === true,
    app: value.app === "share" ? "share" : "rawbt",
  };
}

/** Mini marts are unchanged: the setting does nothing unless this is a phone shop. */
export function effectiveThirdPartyPrint(setting: ThirdPartyPrintSetting, phoneShop: boolean): ThirdPartyPrintSetting {
  return phoneShop ? setting : { ...setting, enabled: false };
}

/** Cloud print (the shop's counter printer) wins when it is on. */
export function shouldSendToPrintApp(setting: ThirdPartyPrintSetting, phoneShop: boolean, cloudPrint: boolean): boolean {
  return effectiveThirdPartyPrint(setting, phoneShop).enabled && !cloudPrint;
}

/** A slip page, as lines of text a thermal app can print. Scripts and styles are dropped,
 *  so a page that prints itself does not print its own program. */
export function htmlToSlipText(html: string): string {
  const withoutProgram = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
  const withBreaks = withoutProgram
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<\/(p|div|tr|h1|h2|li|table|section)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ");
  const decoded = withBreaks
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'");
  const lines = decoded
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line, index, all) => line.length > 0 || (index > 0 && all[index - 1].trim().length > 0));
  const text = lines.join("\n").trim();
  return text ? `${text}\n\n\n` : "";
}
