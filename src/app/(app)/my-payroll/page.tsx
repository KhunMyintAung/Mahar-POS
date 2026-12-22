"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { todayBusinessDate } from "@/lib/dates";
import { fmtMoney } from "@/lib/format";
import { Card, Empty, Input, Spinner, StatCard, Table, cn, useToast } from "@/components/ui";
import { PageHeader } from "@/components/PageHeader";
import { useCurrency } from "@/components/AppShell";

interface Payment {
  id: string; month: string; baseSalary: string; absentDays: string; absentDeduction: string;
  advanceDeduction: string; commission: string; bonus: string; attendanceBonus: string;
  otherDeduction: string; deposit: string; net: string; createdAt: string;
}
interface MyPayroll {
  month: string;
  staff: { id: string; name: string; position: string | null; salary: string; attendanceBonus: string; deposit: string; startDate: string | null; active: boolean };
  current: {
    present: number; absent: number; half: number; leave: number; absentDays: number;
    absentDeduction: string; advance: string; commission: string; attendanceBonus: string;
    deposit: string; grossBase: string; net: string;
    guarantee: { previous: string; currentMonth: string; withdrawn: string; remaining: string };
    payment: { id: string; month: string; net: string; absentDays: string; deposit: string } | null;
  } | null;
  attendance: { date: string; status: string }[];
  deposit: { kept: string; bonus: string; profit: string; withdrawn: string; balance: string };
  payments: Payment[];
  withdrawals: { id: string; amount: string; date: string; note: string | null }[];
}

/** My Salary: a staff member's own login sees only their own salary, absent days and
 *  deposit balance. The balance stays shown until withdrawn and can be withdrawn at
 *  any time — there is no waiting period. */
export default function MyPayrollPage() {
  const cur = useCurrency();
  const { push } = useToast();
  const [month, setMonth] = useState(todayBusinessDate().slice(0, 7));
  const [data, setData] = useState<MyPayroll | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let live = true;
    api<MyPayroll>(`/api/v1/staff/me?month=${month}`)
      .then((d) => { if (live) { setData(d); setMissing(false); } })
      .catch((e) => {
        if (!live) return;
        if (String(e?.message ?? "").includes("not linked")) setMissing(true);
        else push(e instanceof Error ? e.message : "Failed", "error");
      });
    return () => { live = false; };
  }, [month, push]);

  if (missing) {
    return (
      <div className="mx-auto max-w-3xl space-y-2">
        <PageHeader title="My Salary" />
        <Card><Empty message="This login is not linked to a staff record. Ask the shop to link your login to your staff record." /></Card>
      </div>
    );
  }
  if (!data) return <Spinner />;

  const money = (v: string) => fmtMoney(v, cur);
  const c = data.current;
  const rows: [string, string][] = c ? [
    ["Basic salary", money(data.staff.salary)],
    ["No days off bonus", money(c.attendanceBonus)],
    ["Absent days", String(c.absentDays)],
    ["Absence deduction", `-${money(c.absentDeduction)}`],
    ...(BigInt(c.advance) !== 0n ? [["Advance", `-${money(c.advance)}`] as [string, string]] : []),
    ...(BigInt(c.commission) !== 0n ? [["Commission", money(c.commission)] as [string, string]] : []),
    ["Deposit kept this month", `-${money(c.deposit)}`],
  ] : [];

  return (
    <div className="mx-auto max-w-3xl space-y-2">
      <PageHeader title="My Salary" lead={<span className="text-xs leading-snug text-gray-600 dark:text-zinc-300">{data.staff.name}{data.staff.position ? ` · ${data.staff.position}` : ""}</span>} />
      <div className="w-44 max-w-full">
        <Input label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <StatCard label={c?.payment ? "Net salary (paid)" : "Net salary"} value={c ? money(c.payment?.net ?? c.net) : "—"} tone="green" />
        <StatCard label="Deposit balance" value={money(data.deposit.balance)} tone="amber" />
      </div>
      <p className="text-xs text-gray-500 dark:text-zinc-400">
        Your deposit balance stays here until you withdraw it. You can withdraw it at any time — there is no waiting period. Ask the shop to pay it out.
      </p>

      <Card>
        <h3 className="mb-1.5 text-sm font-semibold">This month</h3>
        {c ? (
          <>
            <div className="space-y-1 text-sm">
              {rows.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3">
                  <span className="text-gray-600 dark:text-zinc-300">{label}</span>
                  <b className="whitespace-nowrap tabular-nums">{value}</b>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-1.5 font-semibold dark:border-night-750">
                <span>{c.payment ? "Net salary (paid)" : "Net salary"}</span>
                <b className="whitespace-nowrap tabular-nums">{money(c.payment?.net ?? c.net)}</b>
              </div>
            </div>
            <p className="mt-2 text-xs tabular-nums text-gray-500 dark:text-zinc-400">
              {`Absent ${c.absent} · Half day ${c.half} · Leave ${c.leave}`}
            </p>
          </>
        ) : <Empty message="No figures for this month yet." />}
      </Card>

      <Card>
        <h3 className="mb-1.5 text-sm font-semibold">Deposit balance</h3>
        <div className="space-y-1 text-sm">
          {([
            ["Deposit kept in all", money(data.deposit.kept)],
            ...(BigInt(data.deposit.bonus) + BigInt(data.deposit.profit) !== 0n
              ? [["Bonus held", money((BigInt(data.deposit.bonus) + BigInt(data.deposit.profit)).toString())] as [string, string]] : []),
            ["Withdrawn in all", `-${money(data.deposit.withdrawn)}`],
          ] as [string, string][]).map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-3">
              <span className="text-gray-600 dark:text-zinc-300">{label}</span>
              <b className="whitespace-nowrap tabular-nums">{value}</b>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-1.5 text-base font-semibold dark:border-night-750">
            <span>Deposit balance</span>
            <b className="whitespace-nowrap tabular-nums">{money(data.deposit.balance)}</b>
          </div>
        </div>
        {data.withdrawals.length > 0 && (
          <div className="mt-2 border-t border-gray-100 pt-2 dark:border-night-750">
            <div className="mb-1 text-xs font-semibold text-gray-500 dark:text-zinc-400">Withdrawn</div>
            {data.withdrawals.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-3 py-0.5 text-sm">
                <span className="min-w-0 truncate text-xs tabular-nums text-gray-500 dark:text-zinc-400 sm:text-sm">{w.date}{w.note ? ` · ${w.note}` : ""}</span>
                <span className="whitespace-nowrap tabular-nums">{money(w.amount)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h3 className="mb-1.5 text-sm font-semibold">Salary history</h3>
        {data.payments.length === 0 ? <Empty message="No salary paid yet" /> : (
          <Table grid headers={["Month", "Absent days", "Deposit kept", "Net salary"]} rightAlign={[1, 2, 3]}>
            {data.payments.map((p) => (
              <tr key={p.id} className={cn(p.month === month && "bg-brand-50/60 dark:bg-brand-500/10")}>
                <td className="px-2.5 py-1.5 tabular-nums">{p.month}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{p.absentDays}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{money(p.deposit)}</td>
                <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{money(p.net)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
