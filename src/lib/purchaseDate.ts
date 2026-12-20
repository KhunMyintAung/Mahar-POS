import { todayBusinessDate } from "./dates";

/**
 * A purchase is recorded on the day it is entered, in the shop's timezone —
 * never backdated to the day the goods were bought, and never future-dated.
 * (Owner rule, 2026-12-20: goods bought yesterday but entered today belong
 * to today.) A caller-supplied date that is not today is ignored, and the
 * adjustment is reported back so the caller can tell the user.
 */
export function resolvePurchaseDate(
  requested: string | undefined,
  today: string = todayBusinessDate(),
): { date: string; requestedDate: string; dateAdjusted: boolean } {
  const requestedDate = requested ?? today;
  return { date: today, requestedDate, dateAdjusted: requestedDate !== today };
}

export function purchaseDateNote(requestedDate: string, date: string): string {
  return `Purchase date ${requestedDate} was not used: a purchase is recorded on the day it is entered, so it was recorded on ${date} (today, shop time).`;
}
