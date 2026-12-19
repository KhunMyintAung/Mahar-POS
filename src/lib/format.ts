// Client-safe formatting helpers. API money values arrive as strings of minor
// units (1/100). No floating point is used for display math.

import { shopZone } from "./dates";

function money(minor: string | number | bigint | null | undefined, currency: string | undefined, cents: (digits: string) => string): string {
  if (minor === null || minor === undefined) return "-";
  const v = BigInt(minor);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = abs % 100n;
  const s = frac === 0n ? whole : `${whole}.${cents(frac.toString().padStart(2, "0"))}`;
  return `${neg ? "-" : ""}${s}${currency ? " " + currency : ""}`;
}

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/** For the screen: the digits after the point are small and raised, 1,234.⁵⁰ */
export function fmtMoney(minor: string | number | bigint | null | undefined, currency?: string): string {
  return money(minor, currency, (digits) => digits.replace(/\d/g, (d) => RAISED[Number(d)]));
}

/** For text that leaves the app, such as a Telegram message: ordinary digits, 1,234.50 */
export function fmtMoneyPlain(minor: string | number | bigint | null | undefined, currency?: string): string {
  return money(minor, currency, (digits) => digits);
}

/** Dates and times are shown in the shop's own time zone (lib/dates.ts); AppShell sets it
 *  from Business.timezone once the shop is known. */
export { isTimeZone, setShopZone as setShopTimeZone } from "./dates";

export function fmtDateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleString("en-GB", {
    timeZone: shopZone(),
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/** A business date (YYYY-MM-DD) as "28 Nov 2026". One format for tables and headings. */
export function fmtBusinessDay(iso: string, withYear = true): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

export function fmtDate(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleDateString("en-GB", { timeZone: shopZone(), day: "2-digit", month: "short", year: "numeric" });
}

export const STATUS_COLORS: Record<string, string> = {
  OPEN: "bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300",
  DRAFT: "bg-gray-100 text-gray-600 dark:bg-zinc-500/15 dark:text-zinc-300",
  CLOSED: "bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  RESULT_ENTERED: "bg-purple-100 text-purple-700 dark:bg-purple-500/10 dark:text-purple-300",
  SETTLED: "bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-300",
  COMPLETED: "bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-300",
  PAID: "bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-300",
  APPROVED: "bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-300",
  PENDING: "bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  PARTIAL: "bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  UNPAID: "bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300",
  OVERDUE: "bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300",
  CANCELLED: "bg-gray-100 text-gray-500 dark:bg-zinc-500/15 dark:text-zinc-400",
  REVERSED: "bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300",
  REOPENED: "bg-purple-100 text-purple-700 dark:bg-purple-500/10 dark:text-purple-300",
  WRITTEN_OFF: "bg-gray-100 text-gray-500 dark:bg-zinc-500/15 dark:text-zinc-400",
};
