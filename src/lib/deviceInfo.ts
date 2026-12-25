/** A short, readable device + browser name from a User-Agent string, for the
 *  activity log: "Redmi Note 8 Pro · Android 14" and "Chrome 131".
 *  The raw string stays available as a tooltip; this is only the label. */

export interface DeviceInfo {
  /** Phone model when the browser sends one, else the kind of device. */
  device: string;
  /** Operating system with its version, when known. */
  os: string;
  /** Browser with its major version, when known. */
  browser: string;
}

const clean = (v: string) => v.replace(/\s+/g, " ").trim();

/** Client Hints stored in front of the UA by lib/requestContext: the exact
 *  model/platform Chrome no longer puts in its reduced User-Agent. */
interface Hints { model?: string; platform?: string; platformVersion?: string; brands?: string }
function hintsOf(raw: string): { hints: Hints; ua: string } {
  if (!raw.startsWith("CH{")) return { hints: {}, ua: raw };
  const end = raw.indexOf("} ");
  if (end < 0) return { hints: {}, ua: raw };
  try {
    return { hints: JSON.parse(raw.slice(2, end + 1)) as Hints, ua: raw.slice(end + 2) };
  } catch {
    return { hints: {}, ua: raw };
  }
}

/** Samsung sends model codes, not names: SM-S918B is a Galaxy S23 Ultra. */
const SAMSUNG: Record<string, string> = {
  "SM-S928": "Galaxy S24 Ultra", "SM-S926": "Galaxy S24+", "SM-S921": "Galaxy S24",
  "SM-S918": "Galaxy S23 Ultra", "SM-S916": "Galaxy S23+", "SM-S911": "Galaxy S23",
  "SM-S908": "Galaxy S22 Ultra", "SM-S906": "Galaxy S22+", "SM-S901": "Galaxy S22",
  "SM-G998": "Galaxy S21 Ultra", "SM-G996": "Galaxy S21+", "SM-G991": "Galaxy S21",
  "SM-A556": "Galaxy A55", "SM-A546": "Galaxy A54", "SM-A356": "Galaxy A35",
  "SM-A346": "Galaxy A34", "SM-A256": "Galaxy A25", "SM-A156": "Galaxy A15",
  "SM-A145": "Galaxy A14", "SM-A057": "Galaxy A05s", "SM-A055": "Galaxy A05",
  "SM-M346": "Galaxy M34", "SM-M146": "Galaxy M14", "SM-F946": "Galaxy Z Fold5",
  "SM-F731": "Galaxy Z Flip5", "SM-X710": "Galaxy Tab S9", "SM-X610": "Galaxy Tab S9 FE",
};
function namedModel(model: string): string {
  const code = model.match(/^SM-[A-Z]\d{3}/i)?.[0]?.toUpperCase();
  const name = code ? SAMSUNG[code] : undefined;
  return name ? `Samsung ${name} (${model})` : model;
}

function androidModel(ua: string): string {
  // Mozilla/5.0 (Linux; Android 14; Redmi Note 8 Pro Build/UP1A...) ...
  // Mozilla/5.0 (Linux; Android 13; SM-S918B) ... / (Linux; U; Android 12; ...)
  const m = ua.match(/Android[^;)]*;\s*(?:U;\s*)?([^;)]+)/i);
  if (!m) return "";
  const model = clean(m[1].split(/\s+Build\//i)[0]);
  // Some browsers send only a language or "Mobile" here, never a model.
  if (/^(mobile|wv|[a-z]{2}[-_][a-z]{2})$/i.test(model)) return "";
  if (/^k$/i.test(model)) return ""; // Chrome's reduced UA placeholder
  return model;
}

function osOf(ua: string): string {
  const android = ua.match(/Android\s+([\d.]+)/i);
  if (android) return `Android ${android[1]}`;
  const ios = ua.match(/(?:iPhone|iPad|iPod)[^)]*OS\s+([\d_]+)/i);
  if (ios) return `iOS ${ios[1].replace(/_/g, ".")}`;
  const mac = ua.match(/Mac OS X\s+([\d_]+)/i);
  if (mac) return `macOS ${mac[1].replace(/_/g, ".")}`;
  const win = ua.match(/Windows NT\s+([\d.]+)/i);
  if (win) return win[1] === "10.0" ? "Windows 10/11" : `Windows ${win[1]}`;
  if (/CrOS/i.test(ua)) return "ChromeOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "";
}

function deviceOf(ua: string): string {
  const model = androidModel(ua);
  if (model) return namedModel(model);
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/iPod/i.test(ua)) return "iPod";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android phone" : "Android tablet";
  if (/Windows/i.test(ua)) return "Windows PC";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/CrOS/i.test(ua)) return "Chromebook";
  if (/Linux/i.test(ua)) return "Linux PC";
  return "Unknown device";
}

function browserOf(ua: string): string {
  // An in-app browser carries Chrome/Safari tokens too; name the app first.
  const app: [RegExp, string][] = [
    [/Telegram/i, "Telegram"], [/FBAN|FBAV|FB_IAB/i, "Facebook app"],
    [/Instagram/i, "Instagram app"], [/musical_ly|Bytedance|TikTok/i, "TikTok app"],
    [/Viber/i, "Viber app"], [/WhatsApp/i, "WhatsApp app"],
    [/Line\//i, "LINE app"], [/Zalo/i, "Zalo app"], [/Messenger/i, "Messenger app"],
  ];
  for (const [re, name] of app) if (re.test(ua)) return name;
  // Order matters: Edge/Opera/Samsung all carry "Chrome" too, and Chrome
  // carries "Safari". The first match is the real browser.
  const rules: [RegExp, string][] = [
    [/Edg(?:A|iOS)?\/([\d.]+)/, "Edge"],
    [/OPR\/([\d.]+)/, "Opera"],
    [/SamsungBrowser\/([\d.]+)/, "Samsung Internet"],
    [/FxiOS\/([\d.]+)/, "Firefox"],
    [/Firefox\/([\d.]+)/, "Firefox"],
    [/CriOS\/([\d.]+)/, "Chrome"],
    [/Chrome\/([\d.]+)/, "Chrome"],
    [/Version\/([\d.]+)[^)]*Safari\//, "Safari"],
    [/Safari\/([\d.]+)/, "Safari"],
  ];
  for (const [re, name] of rules) {
    const m = ua.match(re);
    if (m) return `${name} ${m[1].split(".")[0]}${/;\s*wv\)/i.test(ua) ? " (in-app)" : ""}`;
  }
  return "Browser";
}

function hintOs(h: Hints): string {
  if (!h.platform) return "";
  const v = h.platformVersion?.split(".")[0];
  if (/windows/i.test(h.platform)) {
    const n = Number(v);
    return n >= 13 ? "Windows 11" : n >= 1 ? "Windows 10" : "Windows";
  }
  if (/android/i.test(h.platform)) return v && v !== "0" ? `Android ${v}` : "Android";
  if (/macos/i.test(h.platform)) return h.platformVersion ? `macOS ${h.platformVersion}` : "macOS";
  return h.platform;
}

function hintBrowser(h: Hints): string {
  // "Google Chrome";v="131.0.6778.200", "Chromium";v=..., "Not(A:Brand";v="99"
  const brands = [...(h.brands ?? "").matchAll(/"([^"]+)";v="([\d.]+)"/g)]
    .filter(([, name]) => !/not.*brand|chromium/i.test(name));
  const pick = brands.find(([, name]) => /chrome|edge|opera|samsung/i.test(name)) ?? brands[0];
  return pick ? `${pick[1].replace(/^Google /, "")} ${pick[2].split(".")[0]}` : "";
}

export function deviceInfo(userAgent?: string | null): DeviceInfo | null {
  const raw = userAgent?.trim();
  if (!raw) return null;
  if (raw === "This device") return { device: "This device", os: "", browser: "" };
  const { hints, ua } = hintsOf(raw);
  const model = hints.model ? namedModel(clean(hints.model)) : "";
  // An in-app browser name beats the engine name in the hints list.
  const browser = browserOf(ua);
  return {
    device: model || deviceOf(ua),
    os: hintOs(hints) || osOf(ua),
    browser: /app$|Telegram|in-app/.test(browser) ? browser : hintBrowser(hints) || browser,
  };
}

/** "Redmi Note 8 Pro · Android 14 · Chrome 131" — empty parts left out. */
export function deviceLabel(userAgent?: string | null): string {
  const info = deviceInfo(userAgent);
  if (!info) return "";
  return [info.device, info.os, info.browser].filter(Boolean).join(" · ");
}
