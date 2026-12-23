/** Paid-leave dates and allowance maths. Dates are YYYY-MM-DD business dates. */

/** Every date from start to end inclusive; empty when the range is backwards. */
export function leaveDates(start: string, end: string): string[] {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return [];
  const out: string[] = [];
  for (let t = from; t <= to; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export interface LeaveSummary {
  year: string;
  month: string;
  perYear: number;
  perMonth: number;
  usedYear: number;
  usedMonth: number;
  pendingYear: number;
  pendingMonth: number;
  remainingYear: number;
  remainingMonth: number;
}

/** Used = approved leave days (attendance LEAVE); pending = days asked for, not decided.
 *  Remaining counts pending too, so two requests cannot promise the same day twice. */
export function leaveSummary(opts: {
  perYear: number; perMonth: number; month: string;
  usedDates: string[]; pendingDates: string[];
}): LeaveSummary {
  const year = opts.month.slice(0, 4);
  const inYear = (d: string) => d.startsWith(`${year}-`);
  const inMonth = (d: string) => d.startsWith(`${opts.month}-`);
  const usedYear = opts.usedDates.filter(inYear).length;
  const usedMonth = opts.usedDates.filter(inMonth).length;
  const pendingYear = opts.pendingDates.filter(inYear).length;
  const pendingMonth = opts.pendingDates.filter(inMonth).length;
  return {
    year, month: opts.month, perYear: opts.perYear, perMonth: opts.perMonth,
    usedYear, usedMonth, pendingYear, pendingMonth,
    remainingYear: Math.max(0, opts.perYear - usedYear - pendingYear),
    remainingMonth: Math.max(0, opts.perMonth - usedMonth - pendingMonth),
  };
}

/** Why a range cannot be taken, or null. Checks each month and year the range touches
 *  against allowance minus used minus other pending days. */
export function leaveRangeError(opts: {
  perYear: number; perMonth: number; dates: string[];
  usedDates: string[]; pendingDates: string[];
}): string | null {
  const taken = [...opts.usedDates, ...opts.pendingDates];
  const months = [...new Set(opts.dates.map((d) => d.slice(0, 7)))];
  for (const month of months) {
    const want = opts.dates.filter((d) => d.startsWith(`${month}-`)).length;
    const have = taken.filter((d) => d.startsWith(`${month}-`)).length;
    if (have + want > opts.perMonth) return `Leave allowance for ${month} is ${opts.perMonth} day(s); ${have} already used or requested`;
  }
  const years = [...new Set(opts.dates.map((d) => d.slice(0, 4)))];
  for (const year of years) {
    const want = opts.dates.filter((d) => d.startsWith(`${year}-`)).length;
    const have = taken.filter((d) => d.startsWith(`${year}-`)).length;
    if (have + want > opts.perYear) return `Leave allowance for ${year} is ${opts.perYear} day(s); ${have} already used or requested`;
  }
  return null;
}
