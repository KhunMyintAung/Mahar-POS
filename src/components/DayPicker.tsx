"use client";

import { shopZone } from "@/lib/dates";
import { ChevronLeft, ChevronRight } from "lucide-react";

export const todayDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: shopZone() }).format(new Date());
const shiftDay = (d: string, by: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + by);
  return x.toISOString().slice(0, 10);
};

/** Day | All dates, and for a day: previous / date picker / next / back to Today. */
export function DayPicker({ day, allDates, onDay, onAllDates }: {
  day: string;
  allDates: boolean;
  onDay: (day: string) => void;
  onAllDates: (all: boolean) => void;
}) {
  const today = todayDate();
  return (
    <>
      <div className="inline-flex h-9 items-center rounded-lg border border-gray-200 bg-white p-0.5 dark:border-night-700 dark:bg-night-850">
        <button type="button" onClick={() => onAllDates(false)} className={`h-8 whitespace-nowrap rounded-md px-2.5 text-xs font-medium ${!allDates ? "bg-brand-600 text-white" : "text-gray-600 hover:bg-gray-100 dark:text-zinc-300 dark:hover:bg-night-800"}`}>Day</button>
        <button type="button" onClick={() => onAllDates(true)} className={`h-8 whitespace-nowrap rounded-md px-2.5 text-xs font-medium ${allDates ? "bg-brand-600 text-white" : "text-gray-600 hover:bg-gray-100 dark:text-zinc-300 dark:hover:bg-night-800"}`}>All dates</button>
      </div>
      {!allDates && (
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous day" onClick={() => onDay(shiftDay(day, -1))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 dark:text-zinc-300 dark:hover:bg-night-800"><ChevronLeft size={18} /></button>
          <input type="date" value={day} max={today} onChange={(e) => e.target.value && onDay(e.target.value)}
            className="h-9 rounded-lg border border-gray-300 bg-white px-2 text-base leading-tight text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 sm:text-sm" />
          <button type="button" aria-label="Next day" disabled={day >= today} onClick={() => onDay(shiftDay(day, 1))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-night-800"><ChevronRight size={18} /></button>
          {day !== today && <button type="button" onClick={() => onDay(today)} className="ml-0.5 h-9 whitespace-nowrap rounded-lg px-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">Today</button>}
        </div>
      )}
    </>
  );
}
