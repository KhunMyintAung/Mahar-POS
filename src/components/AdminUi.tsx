"use client";

import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search, type LucideIcon } from "lucide-react";
import { Button, cn } from "@/components/ui";

/** Shared chrome for the Grand Admin portal, so every tab matches the current
 *  app: compact rounded cards, Mahar green, Burmese-first labels, mobile cards. */

export const adminInput =
  "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 outline-none placeholder:text-gray-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 sm:text-sm";

export function AdminSection({ icon: Icon, title, hint, actions, children, className, pad = true }: {
  icon?: LucideIcon; title: string; hint?: ReactNode; actions?: ReactNode;
  children: ReactNode; className?: string; pad?: boolean;
}) {
  return (
    <section className={cn("overflow-hidden rounded-xl border border-gray-200/80 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none", className)}>
      <header className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-3 py-2.5 dark:border-night-800 sm:px-4">
        {Icon && (
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300">
            <Icon size={16} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold leading-snug">{title}</h2>
          {hint && <p className="mt-0.5 text-xs leading-snug text-gray-500 dark:text-zinc-400">{hint}</p>}
        </div>
        {actions}
      </header>
      <div className={pad ? "p-3 sm:p-4" : undefined}>{children}</div>
    </section>
  );
}

export function AdminEmpty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="px-4 py-8 text-center">
      <p className="text-sm font-medium text-gray-600 dark:text-zinc-300">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-gray-400 dark:text-zinc-500">{hint}</p>}
    </div>
  );
}

export type PillTone = "green" | "gray" | "red" | "amber" | "brand";
const PILL: Record<PillTone, string> = {
  green: "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300",
  gray: "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-300",
  red: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  brand: "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300",
};

export function AdminPill({ tone = "gray", children, title }: { tone?: PillTone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold leading-[1.4] [word-break:keep-all]", PILL[tone])}>
      {children}
    </span>
  );
}

export function AdminSearch({ value, onChange, placeholder, className }: {
  value: string; onChange: (v: string) => void; placeholder: string; className?: string;
}) {
  return (
    <label className={cn("relative block w-full sm:w-72", className)}>
      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-zinc-500" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cn(adminInput, "pl-9")} />
    </label>
  );
}

/** Client-side paging for the long admin lists: one compact bar, same everywhere. */
export function AdminPager({ page, pages, total, onPage }: {
  page: number; pages: number; total: number; onPage: (p: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <footer className="flex items-center justify-between gap-2 border-t border-gray-100 px-3 py-2 text-xs text-gray-500 dark:border-night-800 dark:text-zinc-400 sm:px-4">
      <span className="tabular-nums">စုစုပေါင်း {total.toLocaleString()} ခု</span>
      <span className="flex items-center gap-1.5">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="ရှေ့စာမျက်နှာ">
          <ChevronLeft size={14} />
        </Button>
        <span className="min-w-14 text-center tabular-nums">{page} / {pages}</span>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="နောက်စာမျက်နှာ">
          <ChevronRight size={14} />
        </Button>
      </span>
    </footer>
  );
}

/** Slice helper that keeps the page in range when a filter shrinks the list. */
export function pageSlice<T>(items: T[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const safe = Math.min(page, pages);
  return { pages, page: safe, rows: items.slice((safe - 1) * size, safe * size) };
}
