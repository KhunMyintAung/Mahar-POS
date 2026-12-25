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
  if (model) return model;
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
    if (m) return `${name} ${m[1].split(".")[0]}`;
  }
  if (/Telegram/i.test(ua)) return "Telegram";
  if (/FBAN|FBAV/i.test(ua)) return "Facebook app";
  return "Browser";
}

export function deviceInfo(userAgent?: string | null): DeviceInfo | null {
  const ua = userAgent?.trim();
  if (!ua) return null;
  if (ua === "This device") return { device: "This device", os: "", browser: "" };
  return { device: deviceOf(ua), os: osOf(ua), browser: browserOf(ua) };
}

/** "Redmi Note 8 Pro · Android 14 · Chrome 131" — empty parts left out. */
export function deviceLabel(userAgent?: string | null): string {
  const info = deviceInfo(userAgent);
  if (!info) return "";
  return [info.device, info.os, info.browser].filter(Boolean).join(" · ");
}
