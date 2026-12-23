"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { todayBusinessDate } from "@/lib/dates";
import { fmtMoney } from "@/lib/format";
import { Button, Card, Empty, Input, Spinner, StatCard, Table, cn, useToast } from "@/components/ui";
import { PageHeader } from "@/components/PageHeader";
import { useAuth, useCurrency } from "@/components/AppShell";
import { isShopOwner } from "@/lib/permissions";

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
  leave: { perYear: number; perMonth: number; usedYear: number; usedMonth: number; pendingYear: number; pendingMonth: number; remainingYear: number; remainingMonth: number };
  deposit: { kept: string; bonus: string; profit: string; withdrawn: string; balance: string };
  payments: Payment[];
  withdrawals: { id: string; amount: string; date: string; note: string | null }[];
}

/** My Salary: a staff member's own login sees only their own salary, absent days and
 *  deposit balance. The balance stays shown until withdrawn and can be withdrawn at
 *  any time — there is no waiting period. */
export default function MyPayrollPage() {
  const cur = useCurrency();
  const { me } = useAuth();
  const router = useRouter();
  // The Owner never sees My Salary (they manage pay in Staff), even by direct link.
  const owner = me ? isShopOwner(me.user) : false;
  useEffect(() => {
    if (owner) router.replace(me?.user.permissions.includes("staff.manage") ? "/staff" : "/");
  }, [owner, me, router]);
  const { push } = useToast();
  const [month, setMonth] = useState(todayBusinessDate().slice(0, 7));
  const [data, setData] = useState<MyPayroll | null>(null);
  const [missing, setMissing] = useState(false);
  const [leaveReqs, setLeaveReqs] = useState<{ id: string; startDate: string; endDate: string; days: number; status: string; reason: string | null }[]>([]);
  const [leaveForm, setLeaveForm] = useState({ startDate: todayBusinessDate(), endDate: todayBusinessDate(), reason: "" });
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (owner) return;
    let live = true;
    api<MyPayroll>(`/api/v1/staff/me?month=${month}`)
      .then((d) => { if (live) { setData(d); setMissing(false); } })
      .catch((e) => {
        if (!live) return;
        if (String(e?.message ?? "").includes("not linked")) setMissing(true);
        else push(e instanceof Error ? e.message : "Failed", "error");
      });
    return () => { live = false; };
  }, [month, push, reloadKey, owner]);

  useEffect(() => {
    if (owner) return;
    api<{ requests: typeof leaveReqs }>(`/api/v1/staff/me/leave?month=${month}`)
      .then((d) => setLeaveReqs(d.requests)).catch(() => {});
  }, [month, reloadKey, owner]);

  async function askLeave() {
    setLeaveBusy(true);
    try {
      await api("/api/v1/staff/me/leave", { method: "POST", body: leaveForm });
      push("Leave requested");
      setLeaveForm({ ...leaveForm, reason: "" });
      setReloadKey((k) => k + 1);
    } catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
    finally { setLeaveBusy(false); }
  }
  async function cancelLeave(id: string) {
    try {
      await api("/api/v1/staff/me/leave", { method: "PATCH", body: { id } });
      setReloadKey((k) => k + 1);
    } catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
  }

  if (owner) return <Spinner />;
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
        <h3 className="mb-1.5 text-sm font-semibold">Leave</h3>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="rounded-lg bg-gray-50 px-2.5 py-2 dark:bg-night-800">
            <div className="text-xs text-gray-500 dark:text-zinc-400">This month</div>
            <b className="tabular-nums">{data.leave.usedMonth} / {data.leave.perMonth}</b>
            <span className="text-gray-600 dark:text-zinc-300"> · Left {data.leave.remainingMonth}</span>
          </div>
          <div className="rounded-lg bg-gray-50 px-2.5 py-2 dark:bg-night-800">
            <div className="text-xs text-gray-500 dark:text-zinc-400">This year</div>
            <b className="tabular-nums">{data.leave.usedYear} / {data.leave.perYear}</b>
            <span className="text-gray-600 dark:text-zinc-300"> · Left {data.leave.remainingYear}</span>
          </div>
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input label="Leave from" type="date" value={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, startDate: e.target.value, endDate: leaveForm.endDate < e.target.value ? e.target.value : leaveForm.endDate })} />
          <Input label="Leave to" type="date" value={leaveForm.endDate} min={leaveForm.startDate} onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })} />
          <div className="flex items-end">
            <Button className="min-h-9 w-full sm:w-auto" disabled={leaveBusy || !leaveForm.startDate || !leaveForm.endDate} onClick={() => void askLeave()}>Request leave</Button>
          </div>
        </div>
        <div className="mt-2">
          <Input label="Reason" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} />
        </div>
        {leaveReqs.length > 0 && (
          <div className="mt-2 border-t border-gray-100 pt-1 dark:border-night-750">
            {leaveReqs.slice(0, 10).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 text-sm">
                <span className="tabular-nums">{r.startDate} – {r.endDate} · {r.days} {r.days === 1 ? "day" : "days"}</span>
                {r.reason && <span className="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-zinc-400">{r.reason}</span>}
                <span className="ml-auto whitespace-nowrap text-xs font-medium">{r.status === "APPROVED" ? "Approved" : r.status === "PENDING" ? "Pending" : r.status === "REJECTED" ? "Rejected" : "Cancelled"}</span>
                {r.status === "PENDING" && (
                  <Button size="sm" variant="secondary" className="min-h-9 px-2.5" onClick={() => void cancelLeave(r.id)}>Cancel</Button>
                )}
              </div>
            ))}
          </div>
        )}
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
