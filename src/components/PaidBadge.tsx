"use client";

import { BadgeCheck } from "lucide-react";
import { cn } from "./ui";

/** The paid-plan profile badge: a gold check beside the shop/username, shown only for a
 *  shop that bought its plan (plan.paid — approved payment or the operator's paid
 *  mark; not the free trial, not a free extension, and not Free).
 *  `iconOnly` is the compact sidebar form next to the small @username. */
export function PaidBadge({ plan, iconOnly = false, className }: {
  plan?: { paid?: boolean; tier?: "PRO" | "FULL" } | null;
  iconOnly?: boolean;
  className?: string;
}) {
  if (!plan?.paid) return null;
  const label = plan.tier === "FULL" ? "Fully Access" : "Basic Plan";
  if (iconOnly) {
    return (
      <span title="Paid plan" aria-label="Paid plan" className={cn("inline-flex shrink-0 text-amber-500 dark:text-amber-400", className)}>
        <BadgeCheck size={13} fill="currentColor" strokeWidth={2.5} className="[&>path:last-child]:stroke-white dark:[&>path:last-child]:stroke-zinc-900" />
      </span>
    );
  }
  return (
    <span
      title="Paid plan"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold leading-tight text-amber-800 ring-1 ring-amber-300/70 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/30",
        className,
      )}
    >
      <BadgeCheck size={12} className="shrink-0" />
      {label}
    </span>
  );
}
