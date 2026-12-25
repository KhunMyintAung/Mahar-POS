"use client";

import { todayBusinessDate } from "@/lib/dates";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { fmtBusinessDay, fmtMoney } from "@/lib/format";
import { StatCard, Card, Spinner, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { CityPrompt } from "@/components/CityPrompt";
import { OnboardingWizard } from "@/components/OnboardingWizard";
import { MaharLogo } from "@/components/MaharLogo";
import { isChristmasSeason } from "@/lib/christmas";

interface Summary {
  wallets: { totalMmk: string; totalThb: string; thbWallets: number; lowBalance: { id: string; name: string; currentBalance: string; minBalance: string }[] };
  credit: { newIssued: string; collected: string; outstanding: string };
  payable: { newIssued: string; paid: string; outstanding: string };
  general: { otherIncome: string; expense: string; netCashMovement: string };
}

interface DashData {
  date: string;
  summary: Summary;
  pos?: {
    salesCount: number;
    salesTotal: string;
    salesProfit: string | null; // null for staff who may not see costs
    lowStock: { id: string; name: string; minStock: number; qty: number }[];
    /** On the shelf and expired, or expiring within a month (YYYY-MM-DD). */
    expiring: { id: string; name: string; qty: number; expiresAt: string }[];
    /** What the shelf cost, and what it is priced at. */
    stockCost: string | null;
    stockRetail: string;
    stockItems: number;
  };
  income?: { sales: string; service: string; topup: string; other: string; total: string; lines: { label: string; amount: string }[] };
  expense?: { total: string; lines: { label: string; amount: string }[] };
  /** Repairs paid that day (those who may see costs). */
  service?: { charge: string; parts: string; expense?: string; profit: string; otherIncome?: string };
}

/** A total and the lines that make it up, in small type. */
function DayLines({ title, total, lines, tone, empty }: {
  title: string; total: string; lines: { label: string; amount: string }[]; tone: "green" | "red"; empty: string;
}) {
  const cur = useCurrency();
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className={tone === "green" ? "inline-flex min-w-0 items-center gap-1.5 text-sm font-medium leading-snug text-brand-700 dark:text-brand-300" : "inline-flex items-center gap-1.5 text-sm font-medium text-red-700/85 dark:text-red-300/80"}>
          <span aria-hidden className={tone === "green" ? "h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" : "h-1.5 w-1.5 rounded-full bg-red-500/60"} />
          {title}
        </span>
        <span className="shrink-0 text-lg font-bold tabular-nums">{fmtMoney(total, cur)}</span>
      </div>
      {lines.length === 0 ? (
        <div className="mt-0.5 text-xs leading-snug text-gray-400 dark:text-zinc-500">{empty}</div>
      ) : (
        <ul className="mt-1 space-y-0.5 text-xs">
          {lines.map((l) => (
            <li key={l.label} className="flex justify-between gap-2">
              <span className="truncate text-gray-600 dark:text-zinc-400">{l.label}</span>
              <span className="shrink-0 tabular-nums">{fmtMoney(l.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


/** Temporary Christmas: a small Santa slides in from the side now and then and dances. */
function ChristmasSanta() {
  return (
    <div aria-hidden className="christmas-santa pointer-events-none fixed bottom-16 right-1 z-30 sm:bottom-10 sm:right-3">
      <svg viewBox="0 0 80 96" className="h-[76px] w-[64px] drop-shadow-[0_4px_6px_rgba(0,0,0,0.25)] sm:h-[96px] sm:w-[80px]">
        {/* waving arm */}
        <g className="christmas-santa-arm">
          <path d="M56 46 L70 30" stroke="#D92323" strokeWidth="9" strokeLinecap="round" />
          <circle cx="71" cy="29" r="5" fill="#F2C49B" />
        </g>
        <path d="M24 46 L12 58" stroke="#D92323" strokeWidth="9" strokeLinecap="round" />
        <circle cx="11" cy="59" r="5" fill="#F2C49B" />
        {/* legs / boots */}
        <path d="M33 76 L31 88" stroke="#7A1F1F" strokeWidth="9" strokeLinecap="round" />
        <path d="M47 76 L50 88" stroke="#7A1F1F" strokeWidth="9" strokeLinecap="round" />
        <ellipse cx="29" cy="90" rx="7" ry="4" fill="#222" />
        <ellipse cx="53" cy="90" rx="7" ry="4" fill="#222" />
        {/* body */}
        <rect x="22" y="40" width="36" height="40" rx="14" fill="#D92323" />
        <rect x="37" y="40" width="6" height="40" fill="#fff" />
        <rect x="22" y="60" width="36" height="7" fill="#222" />
        <rect x="36" y="60" width="8" height="7" fill="none" stroke="#FBBF24" strokeWidth="2" />
        {/* beard + face */}
        <path d="M24 26 C24 44 32 50 40 50 C48 50 56 44 56 26 C48 32 32 32 24 26 Z" fill="#fff" />
        <circle cx="40" cy="24" r="13" fill="#F2C49B" />
        <circle cx="35" cy="23" r="1.8" fill="#222" />
        <circle cx="45" cy="23" r="1.8" fill="#222" />
        <circle cx="40" cy="28" r="2.4" fill="#E58E7A" />
        <path d="M27 30 C30 40 36 44 40 44 C44 44 50 40 53 30 C46 35 34 35 27 30 Z" fill="#fff" />
        {/* hat */}
        <path d="M26 16 C30 4 44 0 54 4 C48 8 50 13 55 16 C45 12 35 12 26 16 Z" fill="#D92323" />
        <circle cx="55" cy="17" r="4.5" fill="#fff" />
        <rect x="25" y="13" width="30" height="7" rx="3.5" fill="#fff" />
      </svg>
    </div>
  );
}

export default function DashboardPage() {
  const cur = useCurrency();
  const [data, setData] = useState<DashData | null>(null);
  const [date, setDate] = useState("");
  const [branchId, setBranchId] = useState("");
  const { branches, featureEnabled, hasPerm } = useAuth();
  const { push } = useToast();
  const router = useRouter();
  const canView = hasPerm("dashboard.view");

  useEffect(() => {
    if (canView) return;
    const start = ([["repair.view", "/repairs"], ["sale.create", "/pos"], ["sale.view", "/sales"], ["item.view", "/items"], ["stock.view", "/items"], ["wallet.view", "/wallets"]] as const)
      .find(([perm]) => hasPerm(perm));
    router.replace(start ? start[1] : "/about");
  }, [canView, hasPerm, router]);

  const load = useCallback(() => {
    if (!canView) return;
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (branchId) params.set("branchId", branchId);
    api<DashData>(`/api/v1/dashboard/summary?${params}`)
      .then(setData)
      .catch((e) => push(e.message, "error"));
  }, [date, branchId, push, canView]);

  useEffect(load, [load]);

  if (!data) return <Spinner />;
  const s = data.summary;
  const todayDate = todayBusinessDate();

  return (
    <div className="relative mx-auto max-w-7xl space-y-2">
      {isChristmasSeason() && (
        <>
          <div aria-hidden className="christmas-snow christmas-snow-dashboard pointer-events-none fixed inset-0 z-[35]" />
          <ChristmasSanta />
        </>
      )}
      <CityPrompt />
      {/* Date + branch sit in the header beside the language switch, so the
          cards below start at the top instead of under a filter row. */}
      <PageHeader title={<>Dashboard</>}>
        {/* Native controls, not Input/Select: those wrap in a label and carry
            w-full, which beat the fixed widths here and blew the phone header
            out over the hamburger. Widths are budgeted for a 360px screen:
            hamburger 36 + date 100 + branch 92 + language 44 + sign-out 36
            + gaps/padding 38 = 346. Both may shrink a little below that. */}
        <input
          type="date"
          aria-label={fmtBusinessDay(data.date)}
          value={date || data.date}
          onChange={(e) => setDate(e.target.value)}
          className="h-9 min-h-9 w-[6.25rem] min-w-[5.5rem] shrink rounded-lg border border-gray-300 bg-white px-1 text-[11px] leading-tight text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 sm:w-40 sm:px-3 sm:text-sm"
        />
        <select
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          aria-label="All branches"
          className="branch-filter h-9 min-h-9 w-[5.75rem] min-w-[4.25rem] shrink truncate rounded-lg border border-gray-300 bg-white px-1 text-xs leading-tight text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 sm:w-44 sm:px-3 sm:text-sm"
        >
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </PageHeader>

      {isChristmasSeason() && (
        <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-[#2E9E63] via-[#3FAE72] to-[#C4554D] px-3 py-2 text-white dark:from-[#1E5C3D] dark:via-[#256B47] dark:to-[#7A3A36]">
          <div aria-hidden className="christmas-snow absolute inset-0 opacity-70" />
          <div className="relative flex min-w-0 items-center gap-2.5">
            <span className="flex aspect-square shrink-0 items-center justify-center rounded-lg bg-white p-0.5 leading-none">
              <MaharLogo size={30} alt="" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-snug">ခရစ္စမတ် ကြိုဆိုပါတယ်</p>
              <p className="truncate text-xs leading-snug text-white/85">Merry Christmas — Mahar POS မှ ကြိုဆိုပါတယ်</p>
            </div>
            <div aria-hidden className="ml-auto hidden shrink-0 gap-1.5 sm:flex">
              {["#F7941D", "#fff", "#FBBF24", "#fff", "#F7941D"].map((c, i) => (
                <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
              ))}
            </div>
          </div>
        </div>
      )}

      <OnboardingWizard />

      {data.income && (
        // Every source the day's money came from, and every kind of expense, each on a line:
        // small enough to sit above the cards, whole enough that nothing entered is missing.
        <Card className="grid gap-2 sm:grid-cols-2 sm:gap-3">
          <DayLines
            title={data.date === todayDate ? "Today's total income" : "Total income"}
            total={data.income.total}
            lines={data.income.lines}
            tone="green"
            empty="No income yet"
          />
          {data.expense && (
            <DayLines
              title="Other expense"
              total={data.expense.total}
              lines={data.expense.lines}
              tone="red"
              empty="No expense yet"
            />
          )}
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {featureEnabled("pos") && data.pos && (
          <>
            <StatCard label="Till sales" value={fmtMoney(data.pos.salesTotal, cur)} sub={`${data.pos.salesCount} ${data.pos.salesCount === 1 ? "sale" : "sales"}`} onClick={() => router.push("/sales")} />
            {data.pos.salesProfit !== null && (
              <StatCard label="Sales Profit" value={fmtMoney(data.pos.salesProfit, cur)} tone={BigInt(data.pos.salesProfit) >= 0n ? "green" : "red"} onClick={() => router.push("/sales")} />
            )}
          </>
        )}
        {featureEnabled("repair") && data.service && (
          <>
            <StatCard
              label="Repair income"
              value={fmtMoney(data.service.charge, cur)}
              sub={BigInt(data.service.otherIncome ?? "0") > 0n ? `Other income ${fmtMoney(data.service.otherIncome ?? "0", cur)}` : undefined}
              onClick={() => router.push("/repairs")}
            />
            <StatCard label="Repair profit" value={fmtMoney(data.service.profit, cur)} sub={`Repair expense ${fmtMoney(data.service.expense ?? "0", cur)}`} tone={BigInt(data.service.profit) >= 0n ? "green" : "red"} onClick={() => router.push("/repairs")} />
          </>
        )}
        {featureEnabled("stock") && data.pos && (
          <>
            {/* What the shelf cost is the figure that matters to an owner: it is money
                already spent and sitting there. The retail figure sits underneath it
                rather than in its own card, because the two are only meaningful together. */}
            {data.pos.stockCost !== null && (
              <StatCard
                label="Stock Value (cost)"
                value={fmtMoney(data.pos.stockCost, cur)}
                sub={`${data.pos.stockItems} ${data.pos.stockItems === 1 ? "item" : "items"} in stock`}
                onClick={() => router.push("/items")}
              />
            )}
            <StatCard
              label="Stock Value (retail)"
              value={fmtMoney(data.pos.stockRetail, cur)}
              sub={data.pos.stockCost !== null ? undefined : `${data.pos.stockItems} ${data.pos.stockItems === 1 ? "item" : "items"} in stock`}
              tone="green"
              onClick={() => router.push("/items")}
            />
          </>
        )}
        {featureEnabled("wallets") && <>
        <StatCard label="Total MMK Balance" value={fmtMoney(s.wallets.totalMmk, cur)} onClick={() => router.push("/wallets")} />
        {/* A shop with no THB wallet has nothing to show here, so the card stays out of the way. */}
        {s.wallets.thbWallets > 0 && (
          <StatCard label="Total THB Balance" value={fmtMoney(s.wallets.totalThb, "THB")} onClick={() => router.push("/wallets")} />
        )}
        </>}
        {featureEnabled("credit") && <>
        <StatCard label="Customer Receivable" value={fmtMoney(s.credit.outstanding, cur)} tone="blue" onClick={() => router.push("/credit")} />
        <StatCard label="Business Payable" value={fmtMoney(s.payable.outstanding, cur)} tone="amber" onClick={() => router.push("/credit?tab=payable")} />
        </>}
        {featureEnabled("incomeExpense") && <>
        <StatCard label="Other income" value={fmtMoney(s.general.otherIncome, cur)} tone="green" sub="Not from till sales" onClick={() => router.push("/income-expense")} />
        {(!data.income || !data.expense) && (
          <StatCard label="Other expense" value={fmtMoney(s.general.expense, cur)} tone="red" onClick={() => router.push("/income-expense")} />
        )}
        <StatCard label="Net cash movement" value={fmtMoney(s.general.netCashMovement, cur)} sub="Till sales and other wallet movement" tone={BigInt(s.general.netCashMovement) >= 0n ? "green" : "red"} onClick={featureEnabled("wallets") && hasPerm("wallet.view") ? () => router.push("/wallets") : undefined} />
        </>}
        {featureEnabled("credit") && <>
        <StatCard label="Credit Collected Today" value={fmtMoney(s.credit.collected, cur)} tone="green" onClick={() => router.push("/credit")} />
        <StatCard label="Payable Paid Today" value={fmtMoney(s.payable.paid, cur)} onClick={() => router.push("/credit?tab=payable")} />
        </>}
      </div>

      {featureEnabled("stock") && data.pos && data.pos.lowStock.length > 0 && (
        <Card>
          <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold leading-snug text-gray-800 dark:text-zinc-200"><span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500/70" />Low stock alerts</h3>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {data.pos.lowStock.map((it) => (
              <li key={it.id}>
                {it.name}: <b className="tabular-nums text-red-700/90 dark:text-red-300/90">{it.qty}</b> <span className="tabular-nums text-gray-500 dark:text-zinc-400">{`(min ${it.minStock})`}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {featureEnabled("items") && data.pos && data.pos.expiring.length > 0 && (
        <Card>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-800 dark:text-zinc-200"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-gold-500/80" />Expiring soon</h3>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {data.pos.expiring.map((it) => (
              <li key={it.id}>
                {it.name}: <b className={`tabular-nums ${it.expiresAt < todayDate ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}`}>{it.expiresAt}</b> <span className="tabular-nums text-gray-500 dark:text-zinc-400">{`(${it.qty} left)`}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {featureEnabled("wallets") && s.wallets.lowBalance.length > 0 && (
        <Card>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-800 dark:text-zinc-200"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-gold-500/80" />Low wallet balance alerts</h3>
          <ul className="space-y-1 text-sm">
            {s.wallets.lowBalance.map((w) => (
              <li key={w.id}>
                {w.name}: <span className="font-medium tabular-nums text-red-700/90 dark:text-red-300/90">{fmtMoney(w.currentBalance)}</span> <span className="tabular-nums text-gray-500 dark:text-zinc-400">{`(min ${fmtMoney(w.minBalance)})`}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

    </div>
  );
}
