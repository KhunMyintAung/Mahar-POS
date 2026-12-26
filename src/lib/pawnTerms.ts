import { addDays } from "@/lib/dates";
import { percentOf } from "@/lib/money";
import { z } from "zod";

export const PAWN_EARLY_RATE = 5;
export const PAWN_MONTHLY_RATE = 10;
export const PAWN_EARLY_DAYS = 15;
export const PAWN_INTEREST_LABEL = "Pawn interest";
export const PAWN_SETTINGS_KEY = "pawn_settings";

export const DEFAULT_PAWN_TERMS = {
  earlyRateBps: PAWN_EARLY_RATE * 100,
  monthlyRateBps: PAWN_MONTHLY_RATE * 100,
  earlyDays: PAWN_EARLY_DAYS,
  termDays: null as number | null,
  advanceLimitBps: null as number | null,
  termsNote: "",
};

export type PawnTerms = typeof DEFAULT_PAWN_TERMS;

export const pawnSettingsSchema = z.object({
  enabled: z.boolean(),
  earlyRateBps: z.number().int().min(0).max(10000),
  monthlyRateBps: z.number().int().min(0).max(10000),
  earlyDays: z.number().int().min(0).max(365),
  termDays: z.number().int().min(1).max(365).nullable(),
  advanceLimitBps: z.number().int().min(1).max(10000).nullable(),
  termsNote: z.string().trim().max(1000),
}).refine((s) => s.earlyRateBps <= s.monthlyRateBps, { path: ["earlyRateBps"], message: "Early interest cannot exceed monthly interest" })
  .refine((s) => s.earlyDays <= (s.termDays ?? 28), { path: ["earlyDays"], message: "Early redemption cannot exceed the pawn term" });

export type PawnSettings = z.infer<typeof pawnSettingsSchema>;

export function parsePawnSettings(value: string | null | undefined): PawnSettings {
  const defaults = { enabled: false, ...DEFAULT_PAWN_TERMS };
  if (!value) return defaults;
  try {
    const result = pawnSettingsSchema.safeParse({ ...defaults, ...JSON.parse(value) });
    if (result.success) return result.data;
  } catch { /* Use the disabled defaults for unreadable settings. */ }
  return defaults;
}

/** One calendar month, clamping to the last day if the next month is shorter. */
export function pawnDueDate(date: string, termDays: number | null = null): string {
  if (termDays !== null) return addDays(date, termDays);
  const start = new Date(`${date}T00:00:00Z`);
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + 1, Math.min(start.getUTCDate(), lastDay))).toISOString().slice(0, 10);
}

export function maxPawnPrincipal(marketValue: bigint, advanceLimitBps: number | null = null): bigint {
  return advanceLimitBps === null ? marketValue * 2n / 3n : marketValue * BigInt(advanceLimitBps) / 10_000n;
}

export function pawnInterest(principal: bigint, intakeDate: string, redeemDate: string, terms: Pick<PawnTerms, "earlyDays" | "earlyRateBps" | "monthlyRateBps"> = DEFAULT_PAWN_TERMS): bigint {
  const rate = redeemDate <= addDays(intakeDate, terms.earlyDays) ? terms.earlyRateBps : terms.monthlyRateBps;
  return percentOf(principal, String(rate / 100));
}

type PawnBalance = Pick<PawnTerms, "earlyDays" | "earlyRateBps" | "monthlyRateBps"> & {
  principal: bigint | string;
  capitalizedInterest?: bigint | string;
  periodInterestPaid?: bigint | string;
  interestCredit?: bigint | string;
  date: string;
  renewedFrom?: string | null;
};

export function pawnMonthlyInterest(balance: bigint, monthlyRateBps: number): bigint {
  return percentOf(balance, String(monthlyRateBps / 100));
}

export function pawnBalance(pawn: Pick<PawnBalance, "principal" | "capitalizedInterest">): bigint {
  return BigInt(pawn.principal) + BigInt(pawn.capitalizedInterest ?? 0);
}

export function pawnInterestDue(pawn: PawnBalance): bigint {
  return pawnMonthlyInterest(pawnBalance(pawn), pawn.monthlyRateBps) - BigInt(pawn.periodInterestPaid ?? 0);
}

export function splitPawnInterestPayment(payment: bigint, due: bigint) {
  const applied = payment < due ? payment : due;
  return { applied, credit: payment - applied };
}

/** Early redemption applies to the original term. A renewal starts the next term
 * after the previous deadline, so paying interest and redeeming on that deadline
 * does not collect a second term's interest. */
export function pawnRedemption(pawn: PawnBalance, redeemDate: string) {
  const balance = pawnBalance(pawn);
  const earned = pawn.renewedFrom
    ? (redeemDate <= pawn.renewedFrom ? 0n : pawnMonthlyInterest(balance, pawn.monthlyRateBps))
    : pawnInterest(balance, pawn.date, redeemDate, pawn);
  const outstanding = earned - BigInt(pawn.periodInterestPaid ?? 0);
  const currentInterest = outstanding > 0n ? outstanding : 0n;
  const refundInterest = outstanding < 0n ? -outstanding : 0n;
  return {
    balance, currentInterest, refundInterest, refundCredit: BigInt(pawn.interestCredit ?? 0),
    interestToCollect: balance - BigInt(pawn.principal) + currentInterest,
  };
}

/** Interest discount at redemption: the collected interest may be set to any
 * amount the shop chooses, below or above the calculated amount. Returns the
 * discount (zero when collecting at or above calculated), or null only for a
 * negative amount. */
export function pawnInterestDiscount(calculated: bigint, adjusted: bigint): bigint | null {
  if (adjusted < 0n) return null;
  return adjusted < calculated ? calculated - adjusted : 0n;
}

/** How much more principal a top-up may add before hitting the advance limit
 * for the item's market value. Interest is flat per period on the balance, so
 * a top-up raises the period interest on the new principal automatically. */
export function pawnTopUpHeadroom(pawn: { marketValue: bigint | string; principal: bigint | string; advanceLimitBps?: number | null }): bigint {
  const headroom = maxPawnPrincipal(BigInt(pawn.marketValue), pawn.advanceLimitBps ?? null) - BigInt(pawn.principal);
  return headroom > 0n ? headroom : 0n;
}
