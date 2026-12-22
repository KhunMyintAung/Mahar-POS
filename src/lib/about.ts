export interface AboutContent {
  appName: string;
  version: string;
  description: string;
  /** Shown as Viber. The primary telephone published on https://maharshwe.shop. */
  viber: string;
  /** Viber chat for `viber`. Empty when no official number is published. */
  viberUrl: string;
  /** Official Telegram bot, not a personal account. */
  telegram: string;
  community: string;
  website: string;
  customerLiveUrl: string;
  copyright: string;
  kbzName: string;
  kbzPayload: string;
  promptPayName: string;
  promptPayPayload: string;
}

export const DEFAULT_ABOUT: AboutContent = {
  appName: "Mahar Mini POS",
  version: "1.0.0",
  description:
    "Mahar Mini POS is cloud software for phone shops, repair shops, and small businesses. Each shop keeps sales, stock, wallets, and reports in its own private workspace. The basic tools are Free; Basic Plan is 15,000 Ks/month after a 60-day trial and Fully Access is 50,000 Ks/month.",
  // 09 778 394 052 is the primary telephone on https://maharshwe.shop (09 799 519 545 is also
  // published there). No Viber community is published, so this opens a chat to that number.
  viber: "09 778 394 052",
  viberUrl: "viber://chat?number=%2B959778394052",
  telegram: "@maharshwebot",
  community: "https://t.me/+2gc9ml7iMgk1ZThl",
  website: "https://maharpos.shop",
  customerLiveUrl: "https://maharpos.shop/#shops",
  copyright: "",
  kbzName: "Khun Myint Aung (*******4052)",
  kbzPayload: "hQZLQlpQYXlhQE8C8FACEFECMTFXFgl3g5QFLSYGEBAfnwgEAQGfJAEwF519efdc3ff89=",
  promptPayName: "MR. KHUN MYINT AUNG",
  promptPayPayload: "00020101021229370016A0000006770101110113006694407024653037645802TH6304DEAC",
};

export function telegramUrl(value: string) {
  if (/^https?:\/\//i.test(value)) return value;
  return value ? `https://t.me/${value.replace(/^@/, "")}` : "";
}

export function externalUrl(value: string) {
  if (!value) return "";
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}
