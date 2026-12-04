/** The language a slip is written in: the language the app is showing, not a second choice.
 *
 *  The switch stores it as `wn-language` (see LanguageProvider). A shop that has not
 *  stored one yet keeps the old currency fallback: Thai for a THB shop, English otherwise.
 *  Once the switch is set, Myanmar, English and Thai each print as that language only.
 */

import type { AppLanguage } from "@/lib/currency";

const KEY = "wn-language";

export function readAppLanguage(): AppLanguage | null {
  try {
    const storage = (globalThis as { localStorage?: { getItem(key: string): string | null } }).localStorage;
    const value = storage?.getItem(KEY);
    if (value === "mm" || value === "en" || value === "th") return value;
  } catch {
    // Private mode: the currency fallback below is used.
  }
  return null;
}

/** App language when the switch has been used, otherwise Thai for THB and English for the rest. */
export function receiptLanguage(currency?: string | null): AppLanguage {
  return readAppLanguage() ?? (currency === "THB" ? "th" : "en");
}
