import { businessDateOf, canonicalBusinessDate, dateRangeUtc } from "./dates";

const PAD_MS = 14 * 60 * 60 * 1000;

/** The instants to load for one business day, wide enough that a session
 *  timezone cannot hide a sale the dashboard already counts that day. */
export function walletDayFetchRange(input: string): { gte: Date; lt: Date } | null {
  const day = canonicalBusinessDate(input);
  if (!day) return null;
  const range = dateRangeUtc(day);
  return { gte: new Date(range.gte.getTime() - PAD_MS), lt: new Date(range.lt.getTime() + PAD_MS) };
}

export function onBusinessDay(instant: Date, input: string): boolean {
  const day = canonicalBusinessDate(input);
  return day !== null && businessDateOf(instant) === day;
}

export interface WalletDayEntry {
  direction: "DEBIT" | "CREDIT";
  amount: bigint;
  refType: string;
  currency: string;
}

export interface WalletDayTotals {
  moneyIn: bigint;
  moneyOut: bigint;
  transfers: bigint;
  withdrawals: bigint;
  /** Cash taken at the till. Part of money in, kept apart so the screen can say so. */
  salesIn: bigint;
  count: number;
}

/** Money in is every debit, including a POS sale. Money out is every credit. */
export function sumWalletDay(entries: WalletDayEntry[]): Record<string, WalletDayTotals> {
  const totals: Record<string, WalletDayTotals> = {};
  for (const entry of entries) {
    const row = (totals[entry.currency] ??= {
      moneyIn: 0n, moneyOut: 0n, transfers: 0n, withdrawals: 0n, salesIn: 0n, count: 0,
    });
    row.count += 1;
    if (entry.direction === "DEBIT") row.moneyIn += entry.amount;
    else row.moneyOut += entry.amount;
    if (entry.refType === "TRANSFER_OUT") row.transfers += entry.amount;
    if (entry.refType === "WITHDRAW") row.withdrawals += entry.amount;
    if (entry.refType === "SALE" && entry.direction === "DEBIT") row.salesIn += entry.amount;
  }
  return totals;
}
