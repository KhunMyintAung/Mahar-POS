"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { Button, Card, Empty, Input, Select, Spinner } from "@/components/ui";
import { api } from "@/lib/client";
import { isDeviceShop } from "@/lib/device";
import { fmtBusinessDay, fmtMoneyPlain } from "@/lib/format";
import type { PawnReport } from "@/services/pawnReportService";

function MoneyLines({ lines, currency }: { lines: [string, string][]; currency: string }) {
  return (
    <dl className="divide-y divide-gray-100 dark:divide-night-750">
      {lines.map(([label, amount]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
          <dt className="min-w-0 leading-snug text-gray-600 dark:text-zinc-300">{label}</dt>
          <dd className="shrink-0 text-right font-medium tabular-nums">{fmtMoneyPlain(amount, currency)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function PawnReportPage() {
  const { me, hasPerm, branches, featureEnabled } = useAuth();
  const reportsAvailable = featureEnabled("reports");
  const allowed = Boolean(me?.pawnEnabled) && hasPerm("pawn.manage")
    && (me?.user.roleName === "Owner" || hasPerm("report.view")) && reportsAvailable && !isDeviceShop();
  const [month, setMonth] = useState("");
  const [branchId, setBranchId] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; report?: PawnReport; error?: string }>();
  const key = JSON.stringify([month, branchId, refresh]);

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    const params = new URLSearchParams();
    if (month) params.set("month", month);
    if (branchId) params.set("branchId", branchId);
    api<PawnReport>(`/api/v1/pawns/report?${params}`).then((report) => {
      if (active) setResult({ key, report });
    }).catch((error: Error) => {
      if (active) setResult({ key, error: error.message });
    });
    return () => { active = false; };
  }, [allowed, branchId, key, month]);

  if (!allowed) return <Empty message={me?.plan?.plan === "FREE" ? "Reports require Basic Plan" : "You do not have permission to view pawn reports"} />;

  const current = result?.key === key ? result : undefined;
  const report = current?.report;

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      <PageHeader title="Pawn report" lead={<>
        <Input className="h-9! min-h-9! py-1! sm:min-h-9!" type="month" label="Month" value={month || result?.report?.month || ""} onChange={(event) => setMonth(event.target.value)} />
        {branches.length > 1 && (
          <Select className="h-9! min-h-9! py-1! sm:min-h-9!" label="Branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            <option value="">All branches</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </Select>
        )}
      </>}>
        {me?.user.roleName === "Owner" && <Link href="/items/pawns/import" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Import CSV</Link>}
        <Link href="/items/pawns" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Pawn items</Link>
      </PageHeader>

      {!current && <Spinner />}
      {current?.error && <Card>
        <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">{current.error}</p>
        <Button variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Try again</Button>
      </Card>}

      {report?.currencies.map((summary) => (
        <section key={summary.currency} className="space-y-2" aria-label={summary.currency}>
          {report.currencies.length > 1 && <h2 className="font-semibold">{summary.currency}</h2>}
          <div className="grid items-start gap-2 lg:grid-cols-2">
            <Card>
              <div className="mb-2">
                <h2 className="font-semibold">Current pawn balances</h2>
                <p className="text-sm text-gray-500 dark:text-zinc-400">{fmtBusinessDay(report.today)}</p>
              </div>
              <dl className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <div className="flex gap-2"><dt>Active pawns</dt><dd className="font-semibold tabular-nums">{summary.activeCount}</dd></div>
                <div className="flex gap-2"><dt>Overdue</dt><dd className="font-semibold tabular-nums">{summary.overdueCount}</dd></div>
              </dl>
              <p className="text-sm text-gray-500 dark:text-zinc-400">Total receivable</p>
              <p className="mb-1.5 text-xl font-semibold tabular-nums">{fmtMoneyPlain(summary.receivable, summary.currency)}</p>
              <MoneyLines currency={summary.currency} lines={[
                ["Pawn collateral value", summary.marketValue],
                ["Remaining principal", summary.principalDue],
                ["Remaining interest", summary.interestDue],
                ["Prepaid interest held", summary.prepaidHeld],
              ]} />
              <p className="mt-2 text-xs text-gray-500 dark:text-zinc-400">Collateral uses the market value recorded at intake. Receivable uses the remaining principal and scheduled interest.</p>
            </Card>
            <Card>
              <div className="mb-2">
                <h2 className="font-semibold">Monthly pawn activity</h2>
                <p className="text-sm text-gray-500 dark:text-zinc-400">{report.month}</p>
              </div>
              <p className="text-sm text-gray-500 dark:text-zinc-400">Net pawn interest income</p>
              <p className="mb-1.5 text-xl font-semibold tabular-nums">{fmtMoneyPlain(summary.interestIncome, summary.currency)}</p>
              <MoneyLines currency={summary.currency} lines={[
                ["Pawn advances paid out", summary.advanced],
                ["Pawn principal collected", summary.principalRepaid],
                ["Pawn interest collected", summary.interestCollected],
                ["Prepaid interest collected", summary.prepaidCollected],
                ["Prepaid interest applied", summary.prepaidApplied],
                ["Interest refunds paid", summary.refunds],
                ["Net pawn cash movement", summary.cashNet],
              ]} />
              <p className="mt-2 text-xs text-gray-500 dark:text-zinc-400">Net interest includes applied prepayments and deducts refunds of previously recognized interest. Pawn profit also needs shop costs and proceeds from forfeited items.</p>
            </Card>
          </div>
        </section>
      ))}
    </div>
  );
}
