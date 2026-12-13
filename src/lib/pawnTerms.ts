import { addDays } from "@/lib/dates";
import { percentOf } from "@/lib/money";

export const PAWN_EARLY_RATE = 5;
export const PAWN_MONTHLY_RATE = 10;
export const PAWN_EARLY_DAYS = 15;
export const PAWN_INTEREST_LABEL = "Pawn interest";

/** One calendar month, clamping to the last day if the next month is shorter. */
export function pawnDueDate(date: string): string {
  const start = new Date(`${date}T00:00:00Z`);
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + 1, Math.min(start.getUTCDate(), lastDay))).toISOString().slice(0, 10);
}

export function maxPawnPrincipal(marketValue: bigint): bigint {
  return marketValue * 2n / 3n;
}

export function pawnInterest(principal: bigint, intakeDate: string, redeemDate: string): bigint {
  const rate = redeemDate <= addDays(intakeDate, PAWN_EARLY_DAYS) ? PAWN_EARLY_RATE : PAWN_MONTHLY_RATE;
  return percentOf(principal, String(rate));
}
