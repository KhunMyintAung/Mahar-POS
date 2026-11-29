import { businessDateOf, canonicalBusinessDate, isValidMonth, monthRangeUtc } from "./dates";

/** How far a database session timezone can shove a timestamp comparison without
 *  dropping a row that still belongs to the month. */
const PAD_MS = 14 * 60 * 60 * 1000;

/** The fetch window for a day or a month. A day is cut from that month's rows,
 *  so the day cannot miss a movement the month lists. */
export function periodFetchRange(period: string): { gte: Date; lt: Date } | null {
  const day = canonicalBusinessDate(period);
  const month = day ? day.slice(0, 7) : isValidMonth(period) ? period : null;
  if (!month) return null;
  const range = monthRangeUtc(month);
  return { gte: new Date(range.gte.getTime() - PAD_MS), lt: new Date(range.lt.getTime() + PAD_MS) };
}

/** True when the instant falls on the business calendar day, or in the business month. */
export function inBusinessPeriod(instant: Date, period: string): boolean {
  const stamp = businessDateOf(instant);
  const day = canonicalBusinessDate(period);
  if (day) return stamp === day;
  if (isValidMonth(period)) return stamp.slice(0, 7) === period;
  return false;
}

export function filterByBusinessPeriod<T extends { createdAt: Date }>(rows: T[], period: string): T[] {
  return rows.filter((row) => inBusinessPeriod(row.createdAt, period));
}
