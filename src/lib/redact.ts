// Secrets must never land in a log a person reads (the Telegram conversation/audit
// feed, the server console, an audit row): a customer can paste an API key into the
// bot, and a bot reply can carry a VPN key. Redact the shapes we know, by value and
// by label, and leave ordinary text (amounts, voucher numbers, phone numbers) alone.

const PATTERNS: [RegExp, string][] = [
  // VPN keys, in the schemes the shop hands out.
  [/\b(?:ss|vmess|vless|trojan|hysteria2?):\/\/\S+/gi, "[redacted VPN key]"],
  // Provider API keys: OpenAI/DeepSeek (sk-…), Gemini (AIza…).
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted API key]"],
  [/\bAIza[A-Za-z0-9_-]{10,}\b/g, "[redacted API key]"],
  // A Telegram bot token: <bot id>:<35 chars>.
  [/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, "[redacted bot token]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]"],
  // Labelled secrets, whatever the value looks like: password: …, api_key=…,
  // "token": "…" (the label and its punctuation stay, so the log still reads).
  [
    /((?:password|passwd|api[_-]?key|secret|token|private[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
    "$1[redacted]",
  ],
];

/** `text` with every known secret shape replaced by a marker saying what it was. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, marker] of PATTERNS) out = out.replace(pattern, marker);
  return out;
}

/** A field name whose value is a secret even when the value matches no known shape
 *  (a stored bot token, a password hash). Flags like `passwordSet` are not secrets. */
const SECRET_FIELD = /(?:password|passwd|secret|token|api_?key|private_?key|hash)$/i;

export function isSecretField(name: string): boolean {
  return SECRET_FIELD.test(name);
}
