// Mahar POS pricing is three plans: Free, Basic Plan (15,000 Ks/month) and Fully Access
// (50,000 Ks/month). Basic Plan adds detailed Reports; internally it is still tier "PRO".
// A shop is on Basic Plan while `Business.proUntil` is in the future — a paid period or the free trial.

export type Plan = "FREE" | "PRO";

/** How long a new shop (and every shop at launch) gets Pro for free. */
export const TRIAL_DAYS = 60;

/** The paid levels. Basic Plan (tier PRO) is every paid feature; Fully Access is Basic Plan plus the extras that are a
 *  promise rather than a switch — unlimited data and photo input, and quick support. No feature
 *  is turned off for Basic Plan, so a shop's access is the same on both; the tier is billing and support. */
export type ProTier = "PRO" | "FULL";

/** Price in kyat per month, by tier. */
export const TIER_PRICE_MMK: Record<ProTier, number> = { PRO: 15000, FULL: 50000 };

/** Display names for the three plans: Free, Basic Plan and Fully Access. */
export const TIER_DISPLAY_NAME: Record<ProTier, string> = { PRO: "Basic Plan", FULL: "Fully Access" };

/** The Basic Plan price, in kyat per month, shown on the upgrade screen. */
export const PRO_PRICE_MMK = TIER_PRICE_MMK.PRO;

/** A shop can buy any whole number of months at once, from 1 up to this cap. */
export const PRO_MONTH_MIN = 1;
export const PRO_MONTH_MAX = 120;

/** Quick-pick lengths shown beside the month stepper; any other length can be typed. */
export const PRO_MONTH_OPTIONS = [1, 3, 6, 12] as const;

export function isValidProMonths(months: number): boolean {
  return Number.isInteger(months) && months >= PRO_MONTH_MIN && months <= PRO_MONTH_MAX;
}

/** What a longer term saves, in kyat off the total (any tier): 5,000 Ks for every full
 *  6 months bought, so 6 months saves 5,000 and a year saves 10,000. */
export const TERM_SAVING_MMK: Record<number, number> = { 6: 5000, 12: 10000 };

export function proTermSavingMMK(months: number): number {
  return Math.floor(months / 6) * TERM_SAVING_MMK[6];
}

/** Reads a stored tier; anything but FULL is PRO (older shops and payments have none). */
export function tierOf(value: string | null | undefined): ProTier {
  return value === "FULL" ? "FULL" : "PRO";
}

/** The total to pay, in kyat, for `months` of a tier — the monthly price times the months, less
 *  the term saving. The server works this out itself; the client only shows it. */
export function proTotalMMK(tier: ProTier, months: number): number {
  return TIER_PRICE_MMK[tier] * months - proTermSavingMMK(months);
}

/** Thai shops pay in baht by PromptPay, on a price list of their own (not a converted kyat price):
 *  baht per month by tier, and what 6 months and a year save off the total. */
export const TIER_PRICE_THB: Record<ProTier, number> = { PRO: 200, FULL: 300 };
export const TERM_SAVING_THB: Record<number, number> = { 6: 50, 12: 100 };

/** Baht saving, same shape: 50 THB for every full 6 months (a year saves 100). */
export function proTermSavingTHB(months: number): number {
  return Math.floor(months / 6) * TERM_SAVING_THB[6];
}

/** The total to pay, in baht, for `months` of a tier — the Thai price list, same shape as the kyat one. */
export function proTotalTHB(tier: ProTier, months: number): number {
  return TIER_PRICE_THB[tier] * months - proTermSavingTHB(months);
}

/** The date a trial that starts now runs until. */
export function trialUntil(from: Date = new Date()): Date {
  return new Date(from.getTime() + TRIAL_DAYS * 86_400_000);
}

/** Basic Plan's end date after adding `months`, built on whichever is later — now or the current end —
 *  so paying early never loses the days already in hand. Used by the admin extend and the
 *  approval of a shop's payment, so both move the date the same way. */
/** An admin extension is exact: whole months plus whole days (either may be 0, not both
 *  unless ending the plan). Days are capped at a year so a typo cannot grant a decade. */
export const PRO_EXTEND_DAY_MAX = 366;
export function isValidProExtension(months: number, days: number): boolean {
  return Number.isInteger(months) && months >= 0 && months <= PRO_MONTH_MAX
    && Number.isInteger(days) && days >= 0 && days <= PRO_EXTEND_DAY_MAX;
}

export function extendProUntil(proUntil: Date | string | null | undefined, months: number, now: Date = new Date(), days = 0): Date {
  const until = proUntil ? (proUntil instanceof Date ? proUntil : new Date(proUntil)) : null;
  const base = until && until.getTime() > now.getTime() ? until : now;
  const d = new Date(base);
  d.setMonth(d.getMonth() + months);
  d.setDate(d.getDate() + days);
  return d;
}

/** Basic Plan (PRO) while proUntil is still in the future (a paid period or the trial), else FREE. */
export function planOf(proUntil: Date | string | null | undefined, now: Date = new Date()): Plan {
  if (!proUntil) return "FREE";
  const until = proUntil instanceof Date ? proUntil : new Date(proUntil);
  return until.getTime() > now.getTime() ? "PRO" : "FREE";
}

export function isPro(proUntil: Date | string | null | undefined, now: Date = new Date()): boolean {
  return planOf(proUntil, now) === "PRO";
}

/** A paid plan (the profile badge): currently on Basic/Fully Access AND a
 *  bought record is on file: an approved payment, or the operator's paidBadge mark
 *  for a shop that paid outside the slip flow (KPay direct) and was extended from
 *  the admin portal. The free trial alone (proUntil in the future, nothing bought),
 *  a free/granted admin extension with no paid mark, and Free/expired get no badge. */
export function isPaidPlan(plan: Plan, hasBoughtRecord: boolean): boolean {
  return plan === "PRO" && hasBoughtRecord;
}

/** Whole days of Basic Plan left (0 when expired or never set); for the "expires in N days" notice. */
export function proDaysLeft(proUntil: Date | string | null | undefined, now: Date = new Date()): number {
  if (!proUntil) return 0;
  const until = proUntil instanceof Date ? proUntil : new Date(proUntil);
  const ms = until.getTime() - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 86_400_000);
}
