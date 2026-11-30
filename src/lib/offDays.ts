/** Report operating days, stored per shop under OFF_DAYS_KEY. No operating activity means
 *  closed by default. Explicit date overrides win over activity and the weekly schedule.
 *  The weekly schedule still allows a day with real activity to count as worked. */

export const OFF_DAYS_KEY = "off_days";

export interface OffDays {
  /** Weekdays the shop is shut every week: 0 Sunday … 6 Saturday. */
  weekly: number[];
  /** Single dates explicitly marked closed (YYYY-MM-DD). */
  days: string[];
  /** Single dates explicitly marked open, including days without entered business records.
   *  Optional so existing stored settings and report consumers remain compatible. */
  openDays?: string[];
}

export const NO_OFF_DAYS: OffDays = { weekly: [], days: [] };

/** A real calendar date, not merely a string shaped like one (e.g. February 30). */
export function isOffDayDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function parseOffDays(raw: unknown): OffDays {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<OffDays>;
  const weekly = Array.isArray(v.weekly) ? [...new Set(v.weekly.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const dates = (value: unknown): string[] => Array.isArray(value)
    ? [...new Set(value.filter((d): d is string => typeof d === "string" && isOffDayDate(d)))].sort()
    : [];
  const days = dates(v.days);
  const cfg: OffDays = { weekly, days };
  // Older settings need no migration. A conflicting legacy/manual closed mark wins.
  if (Array.isArray(v.openDays)) cfg.openDays = dates(v.openDays).filter((d) => !days.includes(d));
  return cfg;
}

/** Explicitly close/open a date; null clears the override and resumes automatic detection. */
export function markOffDay(cfg: OffDays, date: string, off: boolean | null): OffDays {
  if (!isOffDayDate(date)) return cfg;
  const days = new Set(cfg.days);
  const openDays = new Set(cfg.openDays ?? []);
  days.delete(date);
  openDays.delete(date);
  if (off === true) days.add(date);
  if (off === false) openDays.add(date);
  return { ...cfg, days: [...days].sort(), openDays: [...openDays].sort() };
}

/** `none` is retained for older report consumers; new reports classify quiet days as off. */
export type DayKind = "open" | "off" | "none";

export function dayKind(date: string, active: Set<string>, cfg: OffDays): DayKind {
  if (cfg.days.includes(date)) return "off";
  if (cfg.openDays?.includes(date)) return "open";
  if (active.has(date)) return "open";
  return "off";
}

export interface DayCounts {
  open: number; off: number; none: number; noneDates: string[]; offDates: string[];
  /** Included for precise row tags without inferring activity from net money totals. */
  openDates?: string[];
}

/** Counts an inclusive period up to today; future and pre-shop dates are not counted. */
export function countDays(from: string, to: string, today: string, active: Set<string>, cfg: OffDays): DayCounts {
  const out: DayCounts = { open: 0, off: 0, none: 0, noneDates: [], offDates: [], openDates: [] };
  if (![from, to, today].every(isOffDayDate)) return out;
  const end = to < today ? to : today;
  const d = new Date(`${from}T00:00:00Z`);
  for (let day = from; day <= end; d.setUTCDate(d.getUTCDate() + 1), day = d.toISOString().slice(0, 10)) {
    const k = dayKind(day, active, cfg);
    out[k] += 1;
    if (k === "none") out.noneDates.push(day);
    if (k === "off") out.offDates.push(day);
    if (k === "open") out.openDates!.push(day);
  }
  return out;
}
