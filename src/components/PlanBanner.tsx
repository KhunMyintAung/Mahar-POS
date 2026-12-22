"use client";

import Link from "next/link";
import { Sparkles } from "lucide-react";
import { PRO_PRICE_MMK } from "@/lib/plan";
import { cn } from "@/components/ui";

/** What Basic Plan adds over Free, in a few words for the banner. */
const PRO_LINE = "Detailed reports and exports";

/** A gentle reminder at the top of the app: on Free, invite an upgrade; while the Pro trial is
 *  near its end, remind the shop to keep it. Says nothing when there is plenty of Pro left. */
export function PlanBanner({ plan }: { plan?: { plan: "FREE" | "PRO"; proUntil: string | null; daysLeft: number } }) {
  if (!plan) return null;

  const free = plan.plan === "FREE";
  // On Pro, only speak up in the last two weeks.
  if (!free && plan.daysLeft > 14) return null;

  const price = PRO_PRICE_MMK.toLocaleString("en-US");
  return (
    <Link
      href="/settings?upgrade=1"
      className={cn(
        "no-print mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border px-3 py-2 text-sm leading-snug",
        free
          ? "border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100 dark:hover:bg-brand-500/15 dark:border-brand-900 dark:bg-brand-950/40 dark:text-brand-200"
          : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:hover:bg-amber-500/15 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
      )}
    >
      <Sparkles size={16} className="shrink-0" />
      <span className="font-medium">
        {free
          ? `You're on Free. Upgrade to Basic Plan — ${price} Ks/month`
          : `Basic Plan ends in ${plan.daysLeft} day${plan.daysLeft === 1 ? "" : "s"} — ${price} Ks/month to keep it`}
      </span>
      <span className="text-xs opacity-80">{PRO_LINE}</span>
      <span className="ml-auto whitespace-nowrap font-semibold underline">Upgrade</span>
    </Link>
  );
}
