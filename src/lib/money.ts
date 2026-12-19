// All money amounts are BigInt minor units: 1 unit = 1/100 of the currency.
// MMK in practice has no subunits but we keep scale 2 uniformly for THB satang
// and future currencies. Rates and percentages are decimal strings.
//
// The arithmetic is exact BigInt rational math, not decimal.js: this module is
// imported by client screens (POS and repairs through slip printing, pawns,
// wallets), and decimal.js alone was ~125 KB raw / ~32 KB gzipped in each of
// those bundles for three multiplications. Rounding matches the old
// Decimal ROUND_HALF_UP setting: to nearest, ties away from zero.

export const SCALE = 100n;

/** A decimal string as an exact fraction: value = num / den, den > 0.
 *  Accepts what Decimal accepted here: "129.5", "-0.3", ".5", "5.", "1e-7"
 *  (String(rate / 100) can produce the exponent form for a tiny rate). */
function parseDecimal(s: string): { num: bigint; den: bigint } {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s.trim());
  if (!m || (m[2] === "" && !m[3])) throw new Error(`[DecimalError] Invalid argument: ${s}`);
  const frac = m[3] ?? "";
  let num = BigInt((m[2] || "0") + frac);
  let den = 10n ** BigInt(frac.length);
  const exp = m[4] ? BigInt(m[4]) : 0n;
  // No rate or percent in the app is anywhere near this; it only stops a
  // crafted "1e999999999" from building an astronomically large BigInt.
  if (exp > 1000n || exp < -1000n) throw new Error(`[DecimalError] Invalid argument: ${s}`);
  if (exp > 0n) num *= 10n ** exp;
  else if (exp < 0n) den *= 10n ** -exp;
  return { num: m[1] === "-" ? -num : num, den };
}

/** num / den rounded to an integer, ties away from zero (ROUND_HALF_UP). */
function divRoundHalfUp(num: bigint, den: bigint): bigint {
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = abs / den;
  const r = abs % den;
  const rounded = r * 2n >= den ? q + 1n : q;
  return neg ? -rounded : rounded;
}

/** Parse a user-entered amount string ("1,500.25") into minor units. */
export function toMinor(input: string | number): bigint {
  const s = String(input).replace(/,/g, "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new MoneyError(`Invalid amount: ${input}`);
  const { num, den } = parseDecimal(s);
  // More than 2 decimal places rounds half-up to the minor unit.
  return divRoundHalfUp(num * SCALE, den);
}

/** Minor units -> display string with thousands separators. */
export function formatMinor(minor: bigint | number | string, opts?: { decimals?: boolean }): string {
  const v = BigInt(minor);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / SCALE;
  const frac = abs % SCALE;
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const showFrac = opts?.decimals ?? frac !== 0n;
  const s = showFrac ? `${wholeStr}.${frac.toString().padStart(2, "0")}` : wholeStr;
  return neg ? `-${s}` : s;
}

/** Minor units -> plain decimal string ("1500.25") for APIs/exports. */
export function minorToDecimalString(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const s = `${abs / SCALE}.${(abs % SCALE).toString().padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}

/** Multiply minor units by a decimal-string factor (odds, rate), returns minor units. */
export function mulMinor(minor: bigint, factor: string): bigint {
  const { num, den } = parseDecimal(factor);
  return divRoundHalfUp(minor * num, den);
}

/** percent of minor units: pct is a decimal string like "10" for 10%. */
export function percentOf(minor: bigint, pct: string): bigint {
  const { num, den } = parseDecimal(pct);
  return divRoundHalfUp(minor * num, den * 100n);
}

export function isValidDecimalString(s: string): boolean {
  return /^-?\d+(\.\d+)?$/.test(s.replace(/,/g, "").trim());
}

export class MoneyError extends Error {}

/** Validate a 3D number: exactly three digits, leading zeros preserved. */
export function isThreeDigit(n: string): boolean {
  return /^\d{3}$/.test(n);
}
