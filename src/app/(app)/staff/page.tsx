"use client";

import { todayBusinessDate } from "@/lib/dates";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Eye, EyeOff, Plus } from "lucide-react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { maskedPay, netSalary, paySlipHtml } from "@/lib/payrollMath";
import { shopAddressLine } from "@/lib/shopAddress";
import { printHtmlSlip } from "@/lib/slipPrint";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, StatCard, cn, useToast } from "@/components/ui";
import { PageActions, PageHeader } from "@/components/PageHeader";
import { Pager, usePaged } from "@/components/Pager";
import { matchesWords } from "@/lib/searchWords";
import { useAuth, useCurrency } from "@/components/AppShell";

interface Staff {
  id: string; name: string; phone?: string | null; position?: string | null; salary: string;
  attendanceBonus: string; deposit: string;
  startDate?: string | null; userId?: string | null; note?: string | null; active: boolean;
  endDate?: string | null; nrc?: string | null; dateOfBirth?: string | null; address?: string | null;
  emergencyContact?: string | null; payAccount?: string | null;
  leaveDaysPerYear?: number; leaveDaysPerMonth?: number;
}

/** How long someone has worked: "2y 3m", "5m", "12d", from the hiring date to the leaving
 *  date (or today). Empty without a hiring date. */
function servedFor(start?: string | null, end?: string | null): string {
  if (!start) return "";
  const from = new Date(`${start}T00:00:00Z`);
  const to = end ? new Date(`${end}T00:00:00Z`) : new Date();
  if (Number.isNaN(from.getTime()) || to < from) return "";
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (to.getUTCDate() < from.getUTCDate()) months -= 1;
  if (months < 1) return `${Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86400000))}d`;
  const y = Math.floor(months / 12), m = months % 12;
  return [y ? `${y}y` : "", m ? `${m}m` : ""].filter(Boolean).join(" ");
}
interface Advance { id: string; staffId: string; amount: string; date: string; walletId: string; salaryPaymentId?: string | null; note?: string | null; voidedAt?: string | null }
interface Payment {
  id: string; month: string; baseSalary: string; absentDays: string; absentDeduction: string; advanceDeduction: string;
  commission: string; bonus: string; otherDeduction: string; net: string; walletId: string; createdAt: string;
  attendanceBonus: string; deposit: string;
}
interface Guarantee { previous: string; currentMonth: string; withdrawn: string; remaining: string }
interface PayRow {
  staff: Staff; present: number; absent: number; half: number; leave: number; absentDays: number;
  absentDeduction: string; advance: string; commission: string; net: string; payment: Payment | null;
  attendanceBonus: string; deposit: string; grossBase: string; guarantee: Guarantee;
}
interface Bonus { id: string; staffId: string; amount: string; date: string; walletId?: string | null; held?: boolean; month?: string | null; note?: string | null; voidedAt?: string | null }
/** The held balance: deposit, no days off bonus and profit bonus, less withdrawals.
 *  The whole balance can be withdrawn at any time and stays shown until it is. */
interface DepositBal { staffId: string; kept: string; bonus: string; profit: string; returned: string; held: string; free: string; months: number; firstMonth: string | null }
interface DepositReturn { id: string; staffId: string; amount: string; date: string; walletId: string; note?: string | null; voidedAt?: string | null }
interface EarnCell { salary: string; commission: string; bonus: string; total: string }
interface EarnRow { staff: { id: string; name: string; active: boolean }; months: Record<string, EarnCell>; year: EarnCell; allTime: EarnCell; depositHeld: string; depositMonths: number }
interface BossMonth {
  month: string; netProfit: string; reserve: string; shares: string[]; left: string; done: boolean; bonusGiven: string;
  taken: { id: string; amount: string; walletId: string; createdAt: string; shares?: { name: string; percent: number; amount: string }[] } | null;
}
interface BossShare { year: string; partners: { name: string; percent: number; total: string }[]; months: BossMonth[] }
interface Wallet { id: string; name: string; currency: string; branchId?: string | null; active?: boolean }
interface UserRow { id: string; name: string; role?: { name: string } }

type Tab = "staff" | "attendance" | "leave" | "advances" | "payroll" | "bonus" | "earnings" | "boss";
/** Attendance is present by default: no mark means the person came. Only the
 *  exceptions are tapped (absent / half day / leave); tapping one again clears
 *  it back to present. Payroll already treats an unmarked day as present. */
const EXCEPTIONS = [
  { v: "ABSENT", label: "Absent", cls: "bg-red-600 text-white", row: "bg-red-50/70 dark:bg-red-500/5" },
  { v: "HALF", label: "Half day", cls: "bg-amber-500 text-white", row: "bg-amber-50/70 dark:bg-amber-500/5" },
  { v: "LEAVE", label: "Leave", cls: "bg-gold-500 text-white", row: "bg-orange-50/70 dark:bg-orange-500/5" },
] as const;

const today = () => todayBusinessDate();
const minorToInput = (v: string) => (BigInt(v) / 100n).toString();
const num = (v: string) => parseFloat(v.replace(/,/g, "")) || 0;
/** One person's figures, hidden until that person's eye is used. A total of several people
 *  stays hidden: showing it would show everyone. No separate PIN: this page is already
 *  limited to people who manage staff. */
function payAmount(minor: string | bigint, show: boolean, currency: string, withCode = false) {
  if (!show) return maskedPay(currency);
  const text = typeof minor === "bigint" ? minor.toString() : minor;
  return withCode ? fmtMoney(text, currency) : fmtMoney(text);
}

function PayEye({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={on ? "Hide salary" : "Show salary"} onClick={(event) => { event.stopPropagation(); onClick(); }} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-gray-500 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-night-800">
      {on ? <EyeOff size={14} /> : <Eye size={14} />}
    </button>
  );
}

/** Rows per page by screen width, as on the partner sheet: a phone shows fewer. */
function usePageSize() {
  const [size, setSize] = useState(20);
  useEffect(() => {
    const fit = () => setSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return size;
}

/** A status at a glance: green done/active, amber waiting, gray left/cancelled. */
function Pill({ tone, children }: { tone: "green" | "amber" | "gray" | "red"; children: ReactNode }) {
  const cls = {
    green: "bg-brand-100 text-brand-800 dark:bg-brand-500/10 dark:text-brand-300",
    amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300",
    gray: "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-300",
    red: "bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300",
  }[tone];
  return <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-tight [word-break:keep-all]", cls)}>{children}</span>;
}

/** A heading inside a long form, so its fields read in groups. */
function SectionHead({ children }: { children: ReactNode }) {
  return <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400 sm:col-span-2">{children}</p>;
}

/** Filter chips in one scrolling row on a phone. */
function Chips<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
      {options.map(([v, label]) => (
        <Button key={v} size="sm" variant={value === v ? "primary" : "secondary"} className="min-h-9 shrink-0 px-2.5" onClick={() => onChange(v)}>{label}</Button>
      ))}
    </div>
  );
}

/** Staff Management (switched on in Settings): the staff list with salaries, the day's
 *  attendance, advances paid before payday, and the month's payroll. Paying a salary or an
 *  advance is a Staff Salary expense from the wallet chosen; advances and days off come off
 *  the salary, a linked Service Tech's repair commission is added. */
export default function StaffPage() {
  const [tab, setTab] = useState<Tab>("staff");
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const { push } = useToast();
  const { hasPerm } = useAuth();
  const [shownPay, setShownPay] = useState<string[]>([]);
  const showPay = (staffId: string | null) => staffId != null && shownPay.includes(staffId);
  function togglePay(id: string) {
    setShownPay((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  const loadStaff = useCallback(() => {
    api<Staff[]>("/api/v1/staff").then(setStaff).catch((e) => push(e.message, "error"));
  }, [push]);
  useEffect(() => {
    loadStaff();
    api<Wallet[]>("/api/v1/staff/wallets").then(setWallets).catch(() => {});
    api<UserRow[]>("/api/v1/staff/from-users?all=1").then(setUsers).catch(() => {});
  }, [loadStaff]);

  if (!staff) return <Spinner />;
  const active = staff.filter((s) => s.active);

  return (
    <div className="mx-auto max-w-5xl space-y-2">
      <PageHeader title="Staff Management" lead={<span className="text-xs leading-snug text-gray-600 dark:text-zinc-300">Staff, attendance, advances and salaries. Each advance and each salary is a Staff Salary expense on its own date. The eye beside a name shows that person only.</span>} />
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1 dark:bg-night-800" role="tablist" aria-label="Staff">
        {([["staff", "Staff"], ["attendance", "Attendance"], ["leave", "Leave"], ["advances", "Advances"], ["payroll", "Salary"], ["bonus", "Bonus & Deposit"], ["earnings", "Earnings"],
          // Boss Share shows the shop's profit: only for someone who can see Reports (the owner, not HR).
          ...(hasPerm("report.view") ? [["boss", "Boss Share"]] : [])] as [Tab, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={cn("min-h-9 flex-1 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-medium sm:px-3 sm:text-sm", tab === k ? "bg-white text-brand-700 shadow dark:bg-night-700 dark:text-brand-300" : "text-gray-600 dark:text-zinc-300")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "staff" && <StaffTab staff={staff} users={users} reload={loadStaff} showPay={showPay} togglePay={togglePay} />}
      {tab === "attendance" && <AttendanceTab staff={active} />}
      {tab === "leave" && <LeaveTab reload={loadStaff} />}
      {tab === "advances" && <AdvancesTab staff={staff} wallets={wallets} showPay={showPay} togglePay={togglePay} />}
      {tab === "payroll" && <PayrollTab wallets={wallets} showPay={showPay} togglePay={togglePay} />}
      {tab === "bonus" && <BonusTab staff={staff} wallets={wallets} showPay={showPay} togglePay={togglePay} />}
      {tab === "earnings" && <EarningsTab showPay={showPay} togglePay={togglePay} />}
      {tab === "boss" && <BossTab staff={active} wallets={wallets} />}
    </div>
  );
}

function StaffTab({ staff, users, reload, showPay, togglePay }: { staff: Staff[]; users: UserRow[]; reload: () => void; showPay: (id: string | null) => boolean; togglePay: (id: string) => void }) {
  const cur = useCurrency();
  const blank = {
    name: "", phone: "", position: "", salary: "", attendanceBonus: "", deposit: "", leaveDaysPerYear: "12", leaveDaysPerMonth: "1", startDate: "", userId: "", note: "",
    endDate: "", nrc: "", dateOfBirth: "", address: "", emergencyContact: "", payAccount: "",
  };
  const [editing, setEditing] = useState<Staff | "new" | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  // Users from Users & Roles not yet on this list, so they need not be typed in again.
  const [fromUsers, setFromUsers] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api<{ id: string; name: string }[]>("/api/v1/staff/from-users").then(setFromUsers).catch(() => {});
  }, [staff]);
  async function addUsers() {
    setBusy(true);
    try {
      const r = await api<{ added: number }>("/api/v1/staff/from-users", { method: "POST" });
      push(`${r.added} added`);
      reload();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  function open(s: Staff | "new") {
    setEditing(s);
    setShowDetails(false);
    setForm(s === "new" ? blank : {
      name: s.name, phone: s.phone ?? "", position: s.position ?? "", salary: minorToInput(s.salary),
      attendanceBonus: minorToInput(s.attendanceBonus ?? "0"), deposit: minorToInput(s.deposit ?? "0"),
      leaveDaysPerYear: String(s.leaveDaysPerYear ?? 12), leaveDaysPerMonth: String(s.leaveDaysPerMonth ?? 1),
      startDate: s.startDate ?? "", userId: s.userId ?? "", note: s.note ?? "",
      endDate: s.endDate ?? "", nrc: s.nrc ?? "", dateOfBirth: s.dateOfBirth ?? "", address: s.address ?? "",
      emergencyContact: s.emergencyContact ?? "", payAccount: s.payAccount ?? "",
    });
  }
  async function save(extra?: { active: boolean }) {
    if (!editing) return;
    setBusy(true);
    try {
      // The leaving date is only edited once someone has left; switching off sets it to today.
      const { endDate, ...rest } = form;
      const left = editing !== "new" && !editing.active && extra?.active !== true;
      const body = { ...rest, ...(left ? { endDate } : {}), salary: form.salary || "0", attendanceBonus: form.attendanceBonus || "0", deposit: form.deposit || "0", leaveDaysPerYear: Math.max(0, Math.floor(num(form.leaveDaysPerYear))), leaveDaysPerMonth: Math.max(0, Math.floor(num(form.leaveDaysPerMonth))), ...extra };
      if (editing === "new") await api("/api/v1/staff", { method: "POST", body });
      else await api(`/api/v1/staff/${editing.id}`, { method: "PATCH", body });
      push("Saved");
      setEditing(null);
      reload();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }
  const total = staff.filter((s) => s.active).reduce((n, s) => n + BigInt(s.salary), 0n);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "left">("all");
  const pageSize = usePageSize();
  // Active staff first, then by name; the search covers name, phone and position.
  const visible = staff
    .filter((s) => (filter === "all" || (filter === "active") === s.active) && matchesWords(query, s.name, s.phone, s.position))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  const paged = usePaged(visible, [query, filter], pageSize);
  const loginName = (s: Staff) => {
    const login = s.userId ? users.find((u) => u.id === s.userId)?.name : undefined;
    return login && login !== s.name ? login : null;
  };
  // Switching on/off from the list, without opening the edit form. The leaving date is
  // set to today by the server when switching off (fixable in Edit afterwards).
  async function toggleActive(s: Staff) {
    setBusy(true);
    try {
      await api(`/api/v1/staff/${s.id}`, { method: "PATCH", body: { active: !s.active } });
      push("Saved");
      reload();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageActions>
        <Button className="min-h-9 px-3" onClick={() => open("new")}><Plus size={16} className="mr-1 inline" />New staff</Button>
      </PageActions>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 text-xs leading-relaxed text-gray-600 dark:text-zinc-300 sm:text-sm">
          {`ဝန်ထမ်း ${staff.length} ဦး · လက်ရှိ ${staff.filter((s) => s.active).length} ဦး`}
          <span className="mx-1.5 text-gray-300 dark:text-zinc-600">|</span>
          Monthly salaries: <b className="tabular-nums">{payAmount(total, false, cur, true)}</b>
        </span>
      </div>
      {fromUsers.length > 0 && (
        <Card className="flex flex-wrap items-center gap-2 p-3">
          <span className="min-w-0 flex-1 text-sm">
            {`From Users & Roles, not on this list yet: ${fromUsers.map((u) => u.name).join(", ")}`}
          </span>
          <Button disabled={busy} onClick={() => void addUsers()}>{`Add them (${fromUsers.length})`}</Button>
        </Card>
      )}
      {staff.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="min-w-0 flex-1 basis-full sm:w-56 sm:flex-none sm:basis-auto">
            <Input type="search" aria-label="Search" placeholder="နာမည်၊ ဖုန်း၊ ရာထူး ရှာရန်" value={query} onChange={(e) => setQuery(e.target.value)} className="min-h-9! px-2.5 py-1 text-[13px] [&::-webkit-search-cancel-button]:hidden" />
          </div>
          <Chips value={filter} onChange={setFilter} options={[["all", "အားလုံး"], ["active", "လက်ရှိ"], ["left", "ထွက်ပြီး"]]} />
        </div>
      )}
      {staff.length === 0 ? (
        <Card><Empty message="No staff yet" actionLabel="New staff" onAction={() => open("new")} /></Card>
      ) : visible.length === 0 ? (
        <Card><Empty message="ရှာထားတဲ့ စာသားနဲ့ ကိုက်ညီတဲ့ ဝန်ထမ်း မတွေ့ပါ။" /></Card>
      ) : (
        <>
          <div className="space-y-2 sm:hidden">
            {paged.rows.map((s) => (
              <div key={s.id} className={cn("rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850", !s.active && "opacity-60")}>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                    <span className="truncate">{s.name}</span>
                    <PayEye on={showPay(s.id)} onClick={() => togglePay(s.id)} />
                  </span>
                  {s.active ? <Pill tone="green">Active</Pill> : <Pill tone="gray">Has left</Pill>}
                </div>
                <div className="mt-0.5 truncate text-xs text-gray-500 dark:text-zinc-400">
                  {[s.position, s.phone, loginName(s)].filter(Boolean).join(" · ") || "—"}
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-sm tabular-nums">
                    {payAmount(s.salary, showPay(s.id), cur)}
                    <span className="ml-2 text-xs text-gray-500 dark:text-zinc-400">
                      {[s.startDate, servedFor(s.startDate, s.active ? null : s.endDate)].filter(Boolean).join(" · ")}
                      {!s.active && s.endDate ? ` · ${s.endDate}` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" className="min-h-9" disabled={busy} onClick={() => void toggleActive(s)}>{s.active ? "Switch off" : "Switch on"}</Button>
                    <Button size="sm" variant="secondary" className="min-h-9" onClick={() => open(s)}>Edit</Button>
                  </span>
                </div>
              </div>
            ))}
          </div>
          <Card className="hidden sm:block">
            <Table headers={["Name", "Position", "Phone", "Hiring date", "Worked", "Salary", "Status", ""]} rightAlign={[5]}>
              {paged.rows.map((s) => (
                <tr key={s.id} className={cn(!s.active && "opacity-60")}>
                  <td className="px-2.5 py-1.5 font-medium"><span className="inline-flex items-center gap-1">{s.name}<PayEye on={showPay(s.id)} onClick={() => togglePay(s.id)} /></span>
                    {loginName(s) && <span className="ml-1 text-xs text-gray-500 dark:text-zinc-400">{`· ${loginName(s)}`}</span>}
                  </td>
                  <td className="px-2.5 py-1.5 text-sm">{s.position ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-sm">{s.phone ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-sm tabular-nums">{s.startDate ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-sm tabular-nums">{servedFor(s.startDate, s.active ? null : s.endDate) || "—"}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(s.salary, showPay(s.id), cur)}</td>
                  <td className="min-w-28 whitespace-nowrap px-2.5 py-1.5 text-sm">{s.active ? <Pill tone="green">Active</Pill> : <span className="inline-flex items-center gap-1"><Pill tone="gray">Has left</Pill>{s.endDate ? <span className="text-xs text-gray-500 dark:text-zinc-400 tabular-nums">{s.endDate}</span> : null}</span>}</td>
                  <td className="px-2.5 py-1.5">
                    <span className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void toggleActive(s)}>{s.active ? "Switch off" : "Switch on"}</Button>
                      <Button size="sm" variant="secondary" onClick={() => open(s)}>Edit</Button>
                    </span>
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
          <Pager paged={paged} />
        </>
      )}
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New staff" : "Edit staff"}
        footer={<>
          {editing && editing !== "new" && (
            <Button variant="ghost" disabled={busy} onClick={() => void save({ active: !editing.active })}>{editing.active ? "Switch off" : "Switch on"}</Button>
          )}
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button disabled={busy || !form.name.trim()} onClick={() => void save()}>Save</Button>
        </>}>
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
          <SectionHead>အခြေခံအချက်အလက်</SectionHead>
          <Input className="h-9 px-2.5" label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input className="h-9 px-2.5" label="Position" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} placeholder="Cashier, Technician…" />
          <Input className="h-9 px-2.5" label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input className="h-9 px-2.5" label="Hiring date" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          <SectionHead>လစာနှင့် ဆုကြေး</SectionHead>
          <Input className="h-9 px-2.5" label="Monthly salary" inputMode="decimal" value={form.salary} onChange={(e) => setForm({ ...form, salary: e.target.value })} />
          <Input className="h-9 px-2.5" label="Attendance bonus (monthly)" inputMode="decimal" placeholder="20000" value={form.attendanceBonus} onChange={(e) => setForm({ ...form, attendanceBonus: e.target.value })} />
          <Input className="h-9 px-2.5" label="Deposit kept from salary (monthly)" inputMode="decimal" placeholder="10000" value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} />
          <Input className="h-9 px-2.5" label="Leave days per year" type="number" min={0} max={366} inputMode="numeric" value={form.leaveDaysPerYear} onChange={(e) => setForm({ ...form, leaveDaysPerYear: e.target.value })} />
          <Input className="h-9 px-2.5" label="Leave days per month" type="number" min={0} max={31} inputMode="numeric" value={form.leaveDaysPerMonth} onChange={(e) => setForm({ ...form, leaveDaysPerMonth: e.target.value })} />
          <Select className="h-9 px-2.5 sm:col-span-2" label="Login (for repair commission)" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
            <option value="">— None —</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.role ? ` (${u.role.name})` : ""}</option>)}
          </Select>
          {/* The staff file stays folded: only the basic and pay fields show
              until Details is pressed. */}
          <button type="button" aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}
            className="flex h-9 w-full items-center justify-between rounded-lg border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-night-750 dark:text-zinc-200 dark:hover:bg-night-800 sm:col-span-2">
            <span>{"Staff file"}</span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 dark:text-brand-300">
              {showDetails ? "Hide details" : "Details"}
              <ChevronDown size={14} className={cn("transition-transform", showDetails && "rotate-180")} />
            </span>
          </button>
          {showDetails && (<>
            <Input className="h-9 px-2.5" label="NRC no" value={form.nrc} placeholder="12/LaMaNa(N)123456" onChange={(e) => setForm({ ...form, nrc: e.target.value })} />
            <Input className="h-9 px-2.5" label="Date of birth" type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} />
            <div className="sm:col-span-2">
              <Input className="h-9 px-2.5" label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <Input className="h-9 px-2.5" label="Emergency contact (name, phone)" value={form.emergencyContact} onChange={(e) => setForm({ ...form, emergencyContact: e.target.value })} />
            <Input className="h-9 px-2.5" label="Salary account (KPay, Wave, bank)" value={form.payAccount} onChange={(e) => setForm({ ...form, payAccount: e.target.value })} />
            {editing && editing !== "new" && !editing.active && (
              <Input className="h-9 px-2.5" label="Leaving date" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            )}
            <div className={editing && editing !== "new" && !editing.active ? "" : "sm:col-span-2"}>
              <Input className="h-9 px-2.5" label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </>)}
        </div>
      </Modal>
    </>
  );
}

interface LeaveSummary { perYear: number; perMonth: number; usedYear: number; usedMonth: number; pendingYear: number; pendingMonth: number; remainingYear: number; remainingMonth: number }
interface LeaveRow { id: string; name: string; position: string | null; leaveDaysPerYear: number; leaveDaysPerMonth: number; summary: LeaveSummary }
interface LeaveRequest { id: string; staffId: string; startDate: string; endDate: string; days: number; status: string; reason: string | null }

/** Leave: allowance per year/month the admin sets on each staff record, days used and
 *  left, and requests staff sent from their own login. Approving marks the days paid
 *  leave — no salary deduction, but that month's no-days-off bonus becomes 0. */
function LeaveTab({ reload }: { reload: () => void }) {
  const { push } = useToast();
  const [month, setMonth] = useState(today().slice(0, 7));
  const [data, setData] = useState<{ staff: LeaveRow[]; requests: LeaveRequest[] } | null>(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(() => {
    api<{ staff: LeaveRow[]; requests: LeaveRequest[] }>(`/api/v1/staff/leave?month=${month}`)
      .then(setData).catch((e) => push(e.message, "error"));
  }, [month, push]);
  useEffect(load, [load]);
  async function decide(r: LeaveRequest, approve: boolean) {
    setBusy(r.id);
    try {
      await api(`/api/v1/staff/leave/${r.id}`, { method: "PATCH", body: { approve } });
      push(approve ? "Leave approved" : "Leave rejected");
      load(); reload();
    } catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
    finally { setBusy(""); }
  }
  if (!data) return <Spinner />;
  const nameOf = (id: string) => data.staff.find((s) => s.id === id)?.name ?? "";
  const pending = data.requests.filter((r) => r.status === "PENDING");
  const decided = data.requests.filter((r) => r.status !== "PENDING").slice(0, 20);
  const statusPill = (st: string) => st === "APPROVED"
    ? <Pill tone="green">Approved</Pill>
    : st === "PENDING" ? <Pill tone="amber">Pending</Pill>
    : <Pill tone="gray">{st === "REJECTED" ? "Rejected" : "Cancelled"}</Pill>;
  const reqRow = (r: LeaveRequest) => (
    <div key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-gray-100 py-1.5 text-sm last:border-0 dark:border-night-750">
      <span className="min-w-0 flex-1 truncate font-medium">{nameOf(r.staffId)}</span>
      <span className="whitespace-nowrap tabular-nums text-gray-600 dark:text-zinc-300">{r.startDate} – {r.endDate} · {r.days} {r.days === 1 ? "day" : "days"}</span>
      {r.reason && <span className="w-full truncate text-xs text-gray-500 dark:text-zinc-400 sm:w-auto">{r.reason}</span>}
      {statusPill(r.status)}
      {r.status === "PENDING" && (<>
        <Button size="sm" className="min-h-9 px-2.5" disabled={busy === r.id} onClick={() => void decide(r, true)}>Approve</Button>
        <Button size="sm" variant="secondary" className="min-h-9 px-2.5" disabled={busy === r.id} onClick={() => void decide(r, false)}>Reject</Button>
      </>)}
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="w-44 max-w-full">
        <Input label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>
      <Card>
        <h3 className="mb-1.5 text-sm font-semibold">Leave requests</h3>
        {pending.length === 0 ? <Empty message="No leave waiting" /> : pending.map(reqRow)}
        {decided.length > 0 && <div className="mt-2 border-t border-gray-100 pt-1 dark:border-night-750">{decided.map(reqRow)}</div>}
      </Card>
      <Card>
        <h3 className="mb-1.5 text-sm font-semibold">Leave allowance</h3>
        <Table grid headers={["Staff", "Per year", "Used", "Remaining", "Per month", "Used", "Remaining"]} rightAlign={[1, 2, 3, 4, 5, 6]}>
          {data.staff.map((s) => (
            <tr key={s.id}>
              <td className="px-2 py-1 font-medium">{s.name}</td>
              <td className="px-2 py-1 text-right tabular-nums">{s.summary.perYear}</td>
              <td className="px-2 py-1 text-right tabular-nums">{s.summary.usedYear}{s.summary.pendingYear ? ` (+${s.summary.pendingYear})` : ""}</td>
              <td className="px-2 py-1 text-right font-semibold tabular-nums">{s.summary.remainingYear}</td>
              <td className="px-2 py-1 text-right tabular-nums">{s.summary.perMonth}</td>
              <td className="px-2 py-1 text-right tabular-nums">{s.summary.usedMonth}{s.summary.pendingMonth ? ` (+${s.summary.pendingMonth})` : ""}</td>
              <td className="px-2 py-1 text-right font-semibold tabular-nums">{s.summary.remainingMonth}</td>
            </tr>
          ))}
        </Table>
        <p className="mt-1.5 text-xs text-gray-500 dark:text-zinc-400">Set the days on each staff record (Staff tab, Edit). Leave is paid; a month with leave gets no no-days-off bonus.</p>
      </Card>
    </div>
  );
}

function AttendanceTab({ staff }: { staff: Staff[] }) {
  const [date, setDate] = useState(today());
  // Only exceptions are stored here; a person with no mark is present.
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [loadedDate, setLoadedDate] = useState("");
  const loaded = loadedDate === date;
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const { push } = useToast();
  const stateRef = useRef({ marks, saved, date, saving });
  useEffect(() => { stateRef.current = { marks, saved, date, saving }; });

  useEffect(() => {
    let live = true;
    api<{ staffId: string; status: string }[]>(`/api/v1/staff/attendance?date=${date}`)
      .then((rows) => {
        if (!live) return;
        // A stored PRESENT is the same as no mark now: drop it so it never
        // shows as a change and clears itself on the next save of that person.
        const m = Object.fromEntries(rows.filter((r) => r.status !== "PRESENT").map((r) => [r.staffId, r.status]));
        setMarks(m); setSaved(m); setLoadedDate(date);
      })
      .catch((e) => { if (live) push(e.message, "error"); });
    return () => { live = false; };
  }, [date, push]);

  const changed = staff.filter((s) => (marks[s.id] ?? "") !== (saved[s.id] ?? ""));

  // Autosave, batched: taps feel instant (optimistic), one request follows
  // shortly after the last tap. No Save button to remember.
  useEffect(() => {
    if (!loaded || saving || changed.length === 0) return;
    const timer = setTimeout(() => {
      const { marks: m, saved: sv, date: d } = stateRef.current;
      const entries = staff
        .filter((s) => (m[s.id] ?? "") !== (sv[s.id] ?? ""))
        .map((s) => ({ staffId: s.id, status: m[s.id] ?? "" }));
      if (entries.length === 0) return;
      setSaving(true);
      api("/api/v1/staff/attendance", { method: "PUT", body: { date: d, entries } })
        .then(() => {
          setSaved((prev) => {
            const next = { ...prev };
            for (const e of entries) { if (e.status) next[e.staffId] = e.status; else delete next[e.staffId]; }
            return next;
          });
          setJustSaved(true);
          setTimeout(() => setJustSaved(false), 1600);
        })
        .catch((e) => {
          // Put the tapped rows back the way the server still has them.
          setMarks((prev) => {
            const next = { ...prev };
            for (const en of entries) { const was = sv[en.staffId]; if (was) next[en.staffId] = was; else delete next[en.staffId]; }
            return next;
          });
          push(e instanceof Error ? e.message : "Failed", "error");
        })
        .finally(() => setSaving(false));
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marks, saved, loaded, saving, date]);

  const present = staff.filter((s) => !marks[s.id]).length;
  const count = (v: string) => staff.filter((s) => marks[s.id] === v).length;

  return (
    <Card className="space-y-3 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40 max-w-full"><Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <p className="min-w-0 flex-1 pb-1 text-xs leading-snug text-gray-500 dark:text-zinc-400">
          No tap needed: everyone is present. Tap only leave, absent or a half day; tap again to undo.
        </p>
        <span aria-live="polite" className={cn("pb-1 text-xs font-medium text-gray-400 transition-opacity duration-300 dark:text-zinc-500", saving || justSaved ? "opacity-100" : "opacity-0")}>
          {saving ? "Saving…" : "Saved"}
        </span>
      </div>
      {staff.length > 0 && (
        <p className="text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
          <span>Present</span>{` ${present}/${staff.length}`}
          {EXCEPTIONS.map((st) => <span key={st.v}>{" · "}<span>{st.label}</span>{` ${count(st.v)}`}</span>)}
        </p>
      )}
      {staff.length === 0 ? <Empty message="No staff yet" /> : !loaded ? <Spinner /> : (
        <div className="divide-y divide-gray-100 dark:divide-night-750">
          {staff.map((s) => {
            const mark = marks[s.id] ?? "";
            const ex = EXCEPTIONS.find((st) => st.v === mark);
            return (
              <div key={s.id} className={cn("-mx-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg px-1.5 py-1.5 transition-colors duration-200", ex?.row)}>
                <span className="min-w-28 flex-1 break-words text-sm font-medium leading-snug">{s.name}</span>
                {!mark && <Pill tone="green">Present</Pill>}
                <div className="flex min-w-56 flex-1 gap-1 sm:flex-none" role="group" aria-label={s.name}>
                  {EXCEPTIONS.map((st) => (
                    <button key={st.v} type="button" aria-pressed={mark === st.v}
                      onClick={() => setMarks((prev) => {
                        const next = { ...prev };
                        if (next[s.id] === st.v) delete next[s.id]; else next[s.id] = st.v;
                        return next;
                      })}
                      className={cn("min-h-9 flex-1 whitespace-nowrap rounded-lg border px-2 text-[13px] font-medium transition-all duration-150 active:scale-[0.97] sm:flex-none sm:px-3 sm:text-sm",
                        mark === st.v ? cn(st.cls, "border-transparent shadow-sm") : "border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-night-700 dark:bg-night-800 dark:text-zinc-300 dark:hover:bg-night-750")}>
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="text-xs text-gray-500 dark:text-zinc-400">An absence takes a day&apos;s pay off the salary (salary ÷ days in the month), a half day half of it. Leave is paid.</p>
    </Card>
  );
}

function AdvancesTab({ staff, wallets, showPay, togglePay }: { staff: Staff[]; wallets: Wallet[]; showPay: (id: string | null) => boolean; togglePay: (id: string) => void }) {
  const cur = useCurrency();
  const [rows, setRows] = useState<Advance[] | null>(null);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ staffId: "", amount: "", walletId: "", date: today(), note: "" });
  const [voiding, setVoiding] = useState<Advance | null>(null);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const load = useCallback(() => {
    api<Advance[]>("/api/v1/staff/advances").then(setRows).catch((e) => push(e.message, "error"));
  }, [push]);
  useEffect(load, [load]);

  const name = (id: string) => staff.find((s) => s.id === id)?.name ?? "—";
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try { await fn(); push(ok); setShow(false); setVoiding(null); load(); }
    catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
    finally { setBusy(false); }
  }
  const [filter, setFilter] = useState<"all" | "open" | "taken" | "cancelled">("all");
  const pageSize = usePageSize();
  const visible = (rows ?? [])
    .filter((a) => filter === "all" || (filter === "open" ? !a.voidedAt && !a.salaryPaymentId : filter === "taken" ? !a.voidedAt && a.salaryPaymentId : a.voidedAt))
    .sort((a, b) => b.date.localeCompare(a.date));
  const paged = usePaged(visible, filter, pageSize);
  if (!rows) return <Spinner />;
  const open = rows.filter((a) => !a.voidedAt && !a.salaryPaymentId).reduce((n, a) => n + BigInt(a.amount), 0n);
  const statusPill = (a: Advance) => a.voidedAt ? <Pill tone="gray">Cancelled</Pill> : a.salaryPaymentId ? <Pill tone="green">Taken off salary</Pill> : <Pill tone="amber">Open</Pill>;

  return (
    <>
      <PageActions>
        <Button className="min-h-9 px-3 shrink-0" onClick={() => { setForm({ staffId: staff.find((s) => s.active)?.id ?? "", amount: "", walletId: wallets[0]?.id ?? "", date: today(), note: "" }); setShow(true); }}>
          <Plus size={16} className="mr-1 inline" />Give advance
        </Button>
      </PageActions>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs leading-relaxed text-gray-600 dark:text-zinc-300 sm:text-sm">Not yet taken off a salary: <b className="tabular-nums">{payAmount(open, false, cur, true)}</b></span>
      </div>
      {rows.length > 0 && (
        <Chips value={filter} onChange={setFilter} options={[["all", "အားလုံး"], ["open", "Open"], ["taken", "Taken off salary"], ["cancelled", "Cancelled"]]} />
      )}
      {rows.length === 0 ? (
        <Card><Empty message="No advances" actionLabel="Give advance" onAction={() => { setForm({ staffId: staff.find((s) => s.active)?.id ?? "", amount: "", walletId: wallets[0]?.id ?? "", date: today(), note: "" }); setShow(true); }} /></Card>
      ) : visible.length === 0 ? (
        <Card><Empty message="ဒီအမျိုးအစားမှာ ကြိုတင်ငွေ မရှိပါ။" /></Card>
      ) : (
        <>
          <div className="space-y-2 sm:hidden">
            {paged.rows.map((a) => (
              <div key={a.id} className={cn("rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850", a.voidedAt && "opacity-50")}>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                    <span className="truncate">{name(a.staffId)}</span>
                    <PayEye on={showPay(a.staffId)} onClick={() => togglePay(a.staffId)} />
                  </span>
                  <span className="font-semibold tabular-nums">{payAmount(a.amount, showPay(a.staffId), cur)}</span>
                </div>
                <div className="mt-0.5 truncate text-xs text-gray-500 dark:text-zinc-400">
                  {[a.date, wallets.find((w) => w.id === a.walletId)?.name, a.note].filter(Boolean).join(" · ")}
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-1.5">
                  {statusPill(a)}
                  {!a.voidedAt && !a.salaryPaymentId && <Button size="sm" variant="ghost" className="min-h-9" onClick={() => setVoiding(a)}>Cancel</Button>}
                </div>
              </div>
            ))}
          </div>
          <Card className="hidden sm:block">
            <Table headers={["Date", "Staff", "Amount", "Wallet", "Note", "Status", ""]} rightAlign={[2]}>
              {paged.rows.map((a) => (
                <tr key={a.id} className={cn(a.voidedAt && "opacity-50 line-through")}>
                  <td className="px-2.5 py-1.5 text-sm">{a.date}</td>
                  <td className="px-2.5 py-1.5 font-medium"><span className="inline-flex items-center gap-1">{name(a.staffId)}<PayEye on={showPay(a.staffId)} onClick={() => togglePay(a.staffId)} /></span></td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(a.amount, showPay(a.staffId), cur)}</td>
                  <td className="px-2.5 py-1.5 text-sm">{wallets.find((w) => w.id === a.walletId)?.name ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-sm">{a.note ?? ""}</td>
                  <td className="px-2.5 py-1.5 text-sm">{statusPill(a)}</td>
                  <td className="px-2.5 py-1.5">{!a.voidedAt && !a.salaryPaymentId && <Button size="sm" variant="ghost" onClick={() => setVoiding(a)}>Cancel</Button>}</td>
                </tr>
              ))}
            </Table>
          </Card>
          <Pager paged={paged} />
        </>
      )}
      <p className="text-xs text-gray-500 dark:text-zinc-400">An advance leaves the wallet on the day it is given and is an expense that day. It still comes off the next salary. The salary, including the attendance bonus, is an expense on the day it is paid.</p>
      <Modal open={show} onClose={() => setShow(false)} title="Give advance"
        footer={<>
          <Button variant="secondary" onClick={() => setShow(false)}>Cancel</Button>
          <Button disabled={busy || !form.staffId || !form.walletId || num(form.amount) <= 0}
            onClick={() => void run(() => api("/api/v1/staff/advances", { method: "POST", body: form }), "Advance recorded")}>Save</Button>
        </>}>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Select label="Staff" value={form.staffId} onChange={(e) => setForm({ ...form, staffId: e.target.value })}>
            {staff.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Input label="Amount" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          <Select label="Paid from" value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
          <Input label="Date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          <div className="sm:col-span-2"><Input label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
        </div>
      </Modal>
      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title="Cancel advance"
        footer={<>
          <Button variant="secondary" onClick={() => setVoiding(null)}>Close</Button>
          <Button variant="danger" disabled={busy} onClick={() => voiding && void run(() => api(`/api/v1/staff/advances/${voiding.id}/void`, { method: "POST", body: { reason: "Advance cancelled" } }), "Cancelled")}>Cancel advance</Button>
        </>}>
        <p className="text-sm">{voiding && `${name(voiding.staffId)} · ${payAmount(voiding.amount, true, cur, true)}`}</p>
        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">The money goes back into its wallet.</p>
      </Modal>
    </>
  );
}

function PayrollTab({ wallets, showPay, togglePay }: { wallets: Wallet[]; showPay: (id: string | null) => boolean; togglePay: (id: string) => void }) {
  const cur = useCurrency();
  const { me } = useAuth();
  const [month, setMonth] = useState(today().slice(0, 7));
  const [rows, setRows] = useState<PayRow[] | null>(null);
  const [paying, setPaying] = useState<PayRow | null>(null);
  const [form, setForm] = useState({ month: today().slice(0, 7), walletId: "", commission: "", bonus: "", attendanceBonus: "", deposit: "", otherDeduction: "", absentDays: "", note: "", date: today() });
  const [voiding, setVoiding] = useState<PayRow | null>(null);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const load = useCallback(() => {
    api<{ rows: PayRow[] }>(`/api/v1/staff/payroll?month=${month}`).then((d) => setRows(d.rows)).catch((e) => push(e.message, "error"));
  }, [month, push]);
  useEffect(load, [load]);

  function open(r: PayRow) {
    setPaying(r);
    setForm({
      month, walletId: wallets[0]?.id ?? "", commission: minorToInput(r.commission), bonus: "", attendanceBonus: minorToInput(r.attendanceBonus ?? "0"),
      deposit: minorToInput(r.deposit ?? "0"), otherDeduction: "", absentDays: String(r.absentDays), note: "", date: today(),
    });
  }
  // The month the salary is for can differ from the pay date (e.g. December salary
  // paid in January): reload that month's figures for this person before paying.
  async function changePayMonth(m: string) {
    if (!paying || !m) return;
    setForm((f) => ({ ...f, month: m }));
    try {
      const d = await api<{ rows: PayRow[] }>(`/api/v1/staff/payroll?month=${m}`);
      const r = d.rows.find((x) => x.staff.id === paying.staff.id);
      if (r) {
        setPaying(r);
        setForm((f) => ({ ...f, month: m, commission: minorToInput(r.commission), attendanceBonus: minorToInput(r.attendanceBonus ?? "0"), deposit: minorToInput(r.deposit ?? "0"), absentDays: String(r.absentDays) }));
      }
    } catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
  }
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try { await fn(); push(ok); setPaying(null); setVoiding(null); load(); }
    catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
    finally { setBusy(false); }
  }

  // Gross base pay is the salary plus the attendance bonus. Days off, advances, other
  // deductions and the deposit come off; commission and any other bonus are added.
  const preview = (() => {
    if (!paying) return 0n;
    const [y, m] = form.month.split("-").map(Number);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const basic = BigInt(paying.staff.salary);
    const tenths = BigInt(Math.round(num(form.absentDays) * 10));
    const exact = days > 0 ? (basic * tenths) / BigInt(days * 10) : 0n;
    const minor = (box: string) => BigInt(Math.round(num(box) * 100));
    return netSalary({
      basic,
      attendanceBonus: minor(form.attendanceBonus),
      absentDeduction: ((exact + 50n) / 100n) * 100n,
      advance: BigInt(paying.advance),
      commission: minor(form.commission),
      otherBonus: minor(form.bonus),
      otherDeduction: minor(form.otherDeduction),
      deposit: minor(form.deposit),
    });
  })();

  function printSlip(r: PayRow) {
    const paid = r.payment;
    const basic = BigInt(paid?.baseSalary ?? r.staff.salary);
    const attendanceBonus = BigInt(paid?.attendanceBonus ?? r.attendanceBonus ?? "0");
    const html = paySlipHtml({
      shopName: me?.business?.name ?? "Shop",
      shopLogo: me?.business?.logoUrl ?? undefined,
      shopAddress: shopAddressLine(me?.business),
      shopPhone: me?.business?.phone ?? undefined,
      staffName: r.staff.name,
      month: paid?.month ?? month,
      currency: cur,
      basic,
      attendanceBonus,
      absentDays: Number(paid?.absentDays ?? r.absentDays),
      absentDeduction: BigInt(paid?.absentDeduction ?? r.absentDeduction),
      otherBonus: BigInt(paid?.bonus ?? "0"),
      advance: BigInt(paid?.advanceDeduction ?? r.advance),
      commission: BigInt(paid?.commission ?? r.commission),
      otherDeduction: BigInt(paid?.otherDeduction ?? "0"),
      deposit: BigInt(paid?.deposit ?? r.deposit),
      net: BigInt(paid?.net ?? r.net),
      guarantee: {
        previous: BigInt(r.guarantee?.previous ?? "0"),
        currentMonth: BigInt(r.guarantee?.currentMonth ?? "0"),
        withdrawn: BigInt(r.guarantee?.withdrawn ?? "0"),
        remaining: BigInt(r.guarantee?.remaining ?? "0"),
      },
    });
    if (!printHtmlSlip(`Pay slip · ${r.staff.name}`, html)) {
      push("The browser blocked the print window. Allow pop-ups for this site and try again.", "error");
    }
  }

  const totals = (rows ?? []).reduce((t, r) => ({
    due: t.due + (r.payment ? 0n : BigInt(r.net)),
    paid: t.paid + (r.payment ? BigInt(r.payment.net) : 0n),
  }), { due: 0n, paid: 0n });

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40 max-w-full"><Input label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="Still to pay" value={payAmount(totals.due, false, cur, true)} tone="amber" />
        <StatCard label="Paid this month" value={payAmount(totals.paid, false, cur, true)} tone="green" />
      </div>
      {!rows ? <Card><Spinner /></Card> : rows.length === 0 ? <Card><Empty message="No staff yet" /></Card> : (
        <>
          <div className="space-y-2 sm:hidden">
            {rows.map((r) => (
              <div key={r.staff.id} className={cn("rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850", !r.staff.active && "opacity-60")}>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                    <span className="truncate">{r.staff.name}</span>
                    <PayEye on={showPay(r.staff.id)} onClick={() => togglePay(r.staff.id)} />
                  </span>
                  {r.payment ? <Pill tone="green">Paid</Pill> : <Pill tone="amber">Not paid</Pill>}
                </div>
                <div className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                  {`P ${r.present} · A ${r.absent} · H ${r.half} · L ${r.leave}`}
                  {BigInt(r.payment?.advanceDeduction ?? r.advance) > 0n && <> · Advance {payAmount(r.payment?.advanceDeduction ?? r.advance, showPay(r.staff.id), cur)}</>}
                  {BigInt(r.payment?.commission ?? r.commission) > 0n && <> · Commission {payAmount(r.payment?.commission ?? r.commission, showPay(r.staff.id), cur)}</>}
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-base font-semibold tabular-nums">{payAmount(r.payment?.net ?? r.net, showPay(r.staff.id), cur)}</span>
                  <span className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" className="min-h-9" onClick={() => printSlip(r)}>Print slip</Button>
                    {r.payment
                      ? <Button size="sm" variant="ghost" className="min-h-9" onClick={() => setVoiding(r)}>Cancel</Button>
                      : r.staff.active && <Button size="sm" className="min-h-9 px-3" onClick={() => open(r)}>Pay</Button>}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <Card className="hidden sm:block">
            <Table headers={["Staff", "Gross base", "Days off", "Advance", "Commission", "Net salary", "Status", ""]} rightAlign={[1, 2, 3, 4, 5]}>
              {rows.map((r) => (
                <tr key={r.staff.id}>
                  <td className="px-2.5 py-1.5 font-medium"><span className="inline-flex items-center gap-1">{r.staff.name}<PayEye on={showPay(r.staff.id)} onClick={() => togglePay(r.staff.id)} /></span>
                    <div className="text-xs font-normal text-gray-500 dark:text-zinc-400">{`P ${r.present} · A ${r.absent} · H ${r.half} · L ${r.leave}`}</div>
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.grossBase ?? r.staff.salary, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{r.payment ? r.payment.absentDays : r.absentDays}{BigInt(r.payment?.absentDeduction ?? r.absentDeduction) > 0n && <div className="text-xs text-red-600 dark:text-red-400">-{payAmount(r.payment?.absentDeduction ?? r.absentDeduction, showPay(r.staff.id), cur)}</div>}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.payment?.advanceDeduction ?? r.advance, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.payment?.commission ?? r.commission, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{payAmount(r.payment?.net ?? r.net, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-sm">{r.payment ? <Pill tone="green">Paid</Pill> : <Pill tone="amber">Not paid</Pill>}</td>
                  <td className="px-2.5 py-1.5">
                    <span className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => printSlip(r)}>Print slip</Button>
                      {r.payment
                        ? <Button size="sm" variant="ghost" onClick={() => setVoiding(r)}>Cancel</Button>
                        : r.staff.active && <Button size="sm" onClick={() => open(r)}>Pay</Button>}
                    </span>
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
      <Modal open={Boolean(paying)} onClose={() => setPaying(null)} title={paying ? `Pay salary · ${paying.staff.name} · ${form.month}` : "Pay salary"}
        footer={<>
          <Button variant="secondary" onClick={() => setPaying(null)}>Cancel</Button>
          <Button disabled={busy || !form.walletId || preview < 0n || Boolean(paying?.payment)} onClick={() => paying && void run(() => api("/api/v1/staff/payroll", {
            method: "POST",
            body: {
              staffId: paying.staff.id, month: form.month, walletId: form.walletId, date: form.date, commission: form.commission || "0", bonus: form.bonus || "0",
              otherDeduction: form.otherDeduction || "0", absentDays: num(form.absentDays), note: form.note || undefined,
              attendanceBonus: form.attendanceBonus || "0", deposit: form.deposit || "0",
            },
          }).then(() => { if (form.month !== month) setMonth(form.month); }), "Salary paid")}>Pay</Button>
        </>}>
        {paying && (
          <div className="space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Input label="Salary for month" type="month" value={form.month} onChange={(e) => void changePayMonth(e.target.value)} />
              <Input label="Pay date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            {paying.payment && <p className="rounded-lg bg-amber-50 px-2.5 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{`${form.month} · Paid · ${payAmount(paying.payment.net, true, cur, true)}`}</p>}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
              <span>Basic salary</span><span className="text-right tabular-nums">{payAmount(paying.staff.salary, true, cur)}</span>
              <span>Attendance bonus</span><span className="text-right tabular-nums">{payAmount(BigInt(Math.round(num(form.attendanceBonus) * 100)), true, cur)}</span>
              <span className="font-medium">Gross base pay</span><span className="text-right font-medium tabular-nums">{payAmount(BigInt(paying.staff.salary) + BigInt(Math.round(num(form.attendanceBonus) * 100)), true, cur)}</span>
              <span>Advances to take off</span><span className="text-right tabular-nums">-{payAmount(paying.advance, true, cur)}</span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <SectionHead>ပေါင်းထည့်ငွေ</SectionHead>
              <Input label="Commission" inputMode="decimal" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} />
              <Input label="Other bonus" inputMode="decimal" value={form.bonus} onChange={(e) => setForm({ ...form, bonus: e.target.value })} />
              <Input label="Attendance bonus" inputMode="decimal" value={form.attendanceBonus} onChange={(e) => setForm({ ...form, attendanceBonus: e.target.value })} />
              <SectionHead>နုတ်ငွေ</SectionHead>
              <Input label="Days off (unpaid)" inputMode="decimal" value={form.absentDays} onChange={(e) => setForm({ ...form, absentDays: e.target.value })} />
              <Input label="Deposit kept (held)" inputMode="decimal" value={form.deposit} onChange={(e) => setForm({ ...form, deposit: e.target.value })} />
              <Input label="Other deduction" inputMode="decimal" value={form.otherDeduction} onChange={(e) => setForm({ ...form, otherDeduction: e.target.value })} />
              <SectionHead>ပေးချေမှု</SectionHead>
              <Select label="Paid from" value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
                {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
              <div className="sm:col-span-2"><Input label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2 text-sm font-semibold dark:bg-night-800">
              <span>Net salary</span><span className={cn("whitespace-nowrap text-base tabular-nums", preview < 0n && "text-red-600 dark:text-red-400")}>{payAmount(preview, true, cur, true)}</span>
            </div>
            {num(form.deposit) > 0 && (
              <p className="text-xs text-gray-500 dark:text-zinc-400">{`Into ${paying.staff.name}'s held balance: ${num(form.deposit).toLocaleString("en-US")} MMK (deposit), until withdrawn.`}</p>
            )}
          </div>
        )}
      </Modal>
      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title="Cancel salary"
        footer={<>
          <Button variant="secondary" onClick={() => setVoiding(null)}>Close</Button>
          <Button variant="danger" disabled={busy} onClick={() => voiding?.payment && void run(() => api(`/api/v1/staff/payroll/${voiding.payment!.id}/void`, { method: "POST", body: { reason: "Salary cancelled" } }), "Cancelled")}>Cancel salary</Button>
        </>}>
        <p className="text-sm">{voiding?.payment && `${voiding.staff.name} · ${month} · ${payAmount(voiding.payment.net, true, cur, true)}`}</p>
        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">The money goes back into its wallet and the advances taken off are open again.</p>
      </Modal>
    </>
  );
}

/** Bonuses paid on their own (year end, Thingyan…), and the deposit kept from salaries:
 *  each person's balance, shown until withdrawn, and withdrawable at any time. */
function BonusTab({ staff, wallets, showPay, togglePay }: { staff: Staff[]; wallets: Wallet[]; showPay: (id: string | null) => boolean; togglePay: (id: string) => void }) {
  const cur = useCurrency();
  const [bonuses, setBonuses] = useState<Bonus[] | null>(null);
  const [dep, setDep] = useState<{ balances: DepositBal[]; returns: DepositReturn[] } | null>(null);
  const [form, setForm] = useState<{ kind: "bonus" | "deposit"; staffId: string; amount: string; walletId: string; date: string; note: string } | null>(null);
  const [voiding, setVoiding] = useState<{ kind: "bonus" | "deposit"; id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const load = useCallback(() => {
    api<Bonus[]>("/api/v1/staff/bonuses").then(setBonuses).catch((e) => push(e.message, "error"));
    api<{ balances: DepositBal[]; returns: DepositReturn[] }>("/api/v1/staff/deposits").then(setDep).catch((e) => push(e.message, "error"));
  }, [push]);
  useEffect(load, [load]);
  const name = (id: string) => staff.find((s) => s.id === id)?.name ?? "—";
  const wallet = (id: string) => wallets.find((w) => w.id === id)?.name ?? "—";
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try { await fn(); push(ok); setForm(null); setVoiding(null); load(); }
    catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
    finally { setBusy(false); }
  }
  const pageSize = usePageSize();
  const sortedBonuses = [...(bonuses ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const pagedBonuses = usePaged(sortedBonuses, "", pageSize);
  if (!bonuses || !dep) return <Spinner />;
  const bal = (id: string) => dep.balances.find((b) => b.staffId === id);
  const held = dep.balances.reduce((n, b) => n + BigInt(b.held), 0n);
  const picked = form ? bal(form.staffId) : undefined;

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <StatCard label="Bonuses this year" value={payAmount(bonuses.filter((b) => !b.voidedAt && b.date.startsWith(today().slice(0, 4))).reduce((n, b) => n + BigInt(b.amount), 0n), false, cur, true)} tone="green" />
        <StatCard label="Held for staff" value={payAmount(held, false, cur, true)} tone="amber" />
      </div>

      <PageActions>
        <Button className="min-h-9 px-3 shrink-0" onClick={() => setForm({ kind: "bonus", staffId: staff.find((s) => s.active)?.id ?? "", amount: "", walletId: wallets[0]?.id ?? "", date: today(), note: "" })}>
          <Plus size={16} className="mr-1 inline" />Give bonus
        </Button>
      </PageActions>
      <h3 className="text-sm font-semibold">Bonuses</h3>
      {bonuses.length === 0 ? (
        <Card><Empty message="No bonuses yet" actionLabel="Give bonus" onAction={() => setForm({ kind: "bonus", staffId: staff.find((s) => s.active)?.id ?? "", amount: "", walletId: wallets[0]?.id ?? "", date: today(), note: "" })} /></Card>
      ) : (
        <>
          <div className="space-y-2 sm:hidden">
            {pagedBonuses.rows.map((b) => (
              <div key={b.id} className={cn("rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850", b.voidedAt && "opacity-50")}>
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                    <span className="truncate">{name(b.staffId)}</span>
                    <PayEye on={showPay(b.staffId)} onClick={() => togglePay(b.staffId)} />
                  </span>
                  <span className="font-semibold tabular-nums">{payAmount(b.amount, showPay(b.staffId), cur)}</span>
                </div>
                <div className="mt-0.5 truncate text-xs text-gray-500 dark:text-zinc-400">
                  {[b.date, b.held ? `Held · ${b.month ?? ""}` : wallet(b.walletId ?? ""), b.note].filter(Boolean).join(" · ")}
                </div>
                {!b.voidedAt && (
                  <div className="mt-1 flex justify-end">
                    <Button size="sm" variant="ghost" className="min-h-9" onClick={() => setVoiding({ kind: "bonus", id: b.id, label: `${name(b.staffId)} · ${payAmount(b.amount, showPay(b.staffId), cur, true)}` })}>Cancel</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <Card className="hidden sm:block">
            <Table headers={["Date", "Staff", "Amount", "Wallet", "Note", ""]} rightAlign={[2]}>
              {pagedBonuses.rows.map((b) => (
                <tr key={b.id} className={cn(b.voidedAt && "opacity-50 line-through")}>
                  <td className="px-2.5 py-1.5 text-sm">{b.date}</td>
                  <td className="px-2.5 py-1.5 font-medium"><span className="inline-flex items-center gap-1">{name(b.staffId)}<PayEye on={showPay(b.staffId)} onClick={() => togglePay(b.staffId)} /></span></td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(b.amount, showPay(b.staffId), cur)}</td>
                  <td className="px-2.5 py-1.5 text-sm">{b.held ? `Held · ${b.month ?? ""}` : wallet(b.walletId ?? "")}</td>
                  <td className="px-2.5 py-1.5 text-sm">{b.note ?? ""}</td>
                  <td className="px-2.5 py-1.5">{!b.voidedAt && <Button size="sm" variant="ghost" onClick={() => setVoiding({ kind: "bonus", id: b.id, label: `${name(b.staffId)} · ${payAmount(b.amount, showPay(b.staffId), cur, true)}` })}>Cancel</Button>}</td>
                </tr>
              ))}
            </Table>
          </Card>
          <Pager paged={pagedBonuses} />
        </>
      )}

      <h3 className="pt-1 text-sm font-semibold">Held balance</h3>
      {dep.balances.length > 0 && (
        <div className="space-y-2 sm:hidden">
          {dep.balances.map((b) => (
            <div key={b.staffId} className="rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850">
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                  <span className="truncate">{name(b.staffId)}</span>
                  <PayEye on={showPay(b.staffId)} onClick={() => togglePay(b.staffId)} />
                </span>
                <span className="text-base font-semibold tabular-nums">{payAmount(b.held, showPay(b.staffId), cur)}</span>
              </div>
              <div className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                Deposit kept {payAmount(b.kept, showPay(b.staffId), cur)}
                {" · "}Bonus {payAmount(BigInt(b.bonus) + BigInt(b.profit), showPay(b.staffId), cur)}
                {" · "}Withdrawn {payAmount(b.returned, showPay(b.staffId), cur)}
              </div>
              {BigInt(b.held) > 0n && (
                <div className="mt-1.5 flex justify-end">
                  <Button size="sm" variant="primary" className="min-h-9 px-3"
                    onClick={() => setForm({ kind: "deposit", staffId: b.staffId, amount: minorToInput(b.held), walletId: wallets[0]?.id ?? "", date: today(), note: "" })}>Withdraw</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {(dep.balances.length === 0 || dep.returns.length > 0) && (
      <Card className={cn(dep.balances.length > 0 && dep.returns.length === 0 && "hidden sm:block")}>
        {dep.balances.length === 0 ? <Empty message="Nothing held yet. The deposit goes in at payday, and profit bonuses from Boss Share." /> : (
          <div className="hidden sm:block">
          <Table headers={["Staff", "Deposit", "Bonus", "Withdrawn", "Held", ""]} rightAlign={[1, 2, 3, 4]}>
            {dep.balances.map((b) => (
              <tr key={b.staffId}>
                <td className="px-2.5 py-1.5 font-medium"><span className="inline-flex items-center gap-1">{name(b.staffId)}<PayEye on={showPay(b.staffId)} onClick={() => togglePay(b.staffId)} /></span></td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(b.kept, showPay(b.staffId), cur)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(BigInt(b.bonus) + BigInt(b.profit), showPay(b.staffId), cur)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(b.returned, showPay(b.staffId), cur)}</td>
                <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{payAmount(b.held, showPay(b.staffId), cur)}</td>
                <td className="px-2.5 py-1.5">{BigInt(b.held) > 0n && (
                  <Button size="sm" variant="primary"
                    onClick={() => setForm({ kind: "deposit", staffId: b.staffId, amount: minorToInput(b.held), walletId: wallets[0]?.id ?? "", date: today(), note: "" })}>Withdraw</Button>
                )}</td>
              </tr>
            ))}
          </Table>
          </div>
        )}
        {dep.returns.length > 0 && (
          <div className="border-t border-gray-100 px-2.5 py-2 text-sm dark:border-night-750">
            <div className="mb-1 text-xs font-semibold text-gray-500 dark:text-zinc-400">Withdrawn</div>
            {dep.returns.map((r) => (
              <div key={r.id} className={cn("flex items-center justify-between gap-2 py-1", r.voidedAt && "opacity-50 line-through")}>
                <span className="min-w-0 truncate text-xs tabular-nums sm:text-sm">{`${r.date} · ${name(r.staffId)} · ${wallet(r.walletId)}`}</span>
                <span className="flex items-center gap-2 tabular-nums">{payAmount(r.amount, showPay(r.staffId), cur)}
                  {!r.voidedAt && <Button size="sm" variant="ghost" className="min-h-9 shrink-0" onClick={() => setVoiding({ kind: "deposit", id: r.id, label: `${name(r.staffId)} · ${payAmount(r.amount, true, cur, true)}` })}>Cancel</Button>}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
      )}
      <p className="text-xs text-gray-500 dark:text-zinc-400">{"Each payday the deposit goes into the staff member's held balance. The balance stays shown until it is withdrawn, and it can be withdrawn at any time — there is no waiting period. The no days off bonus is paid with the salary. Withdrawn bonus and deposit go into Income & Expense as Staff Salary; a profit bonus as a withdrawal, since that profit was already counted."}</p>

      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={form?.kind === "deposit" ? "Withdraw held balance" : "Give bonus"}
        footer={<>
          <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
          <Button disabled={busy || !form?.staffId || !form?.walletId || num(form?.amount ?? "") <= 0}
            onClick={() => form && void run(() => api(form.kind === "deposit" ? "/api/v1/staff/deposits" : "/api/v1/staff/bonuses", {
              method: "POST",
              body: { staffId: form.staffId, amount: form.amount, walletId: form.walletId, date: form.date, note: form.note || undefined },
            }), "Saved")}>Save</Button>
        </>}>
        {form && (
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Select label="Staff" value={form.staffId} onChange={(e) => setForm({ ...form, staffId: e.target.value })} disabled={form.kind === "deposit"}>
              {staff.filter((s) => s.active || s.id === form.staffId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Input label="Amount" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            <Select label="Paid from" value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
              {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
            <Input label="Date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            <div className="sm:col-span-2"><Input label="Note" placeholder={form.kind === "bonus" ? "Year end, Thingyan…" : ""} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            {form.kind === "deposit" && picked && (
              <p className="text-sm leading-relaxed tabular-nums sm:col-span-2">{`Deposit balance ${payAmount(picked.held, true, cur, true)} · can be withdrawn at any time`}</p>
            )}
          </div>
        )}
      </Modal>
      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title="Cancel"
        footer={<>
          <Button variant="secondary" onClick={() => setVoiding(null)}>Close</Button>
          <Button variant="danger" disabled={busy} onClick={() => voiding && void run(() => api(`/api/v1/staff/${voiding.kind === "bonus" ? "bonuses" : "deposits"}/${voiding.id}/void`, { method: "POST", body: { reason: "Cancelled" } }), "Cancelled")}>Cancel it</Button>
        </>}>
        <p className="text-sm">{voiding?.label}</p>
        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">The money goes back into its wallet.</p>
      </Modal>
    </>
  );
}

const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-US", { month: "short" });
const yearOptions = () => { const y = Number(today().slice(0, 4)); return [y, y - 1, y - 2, y - 3]; };

/** What each person has earned: month by month for a year, the year, and all time. */
function EarningsTab({ showPay, togglePay }: { showPay: (id: string | null) => boolean; togglePay: (id: string) => void }) {
  const cur = useCurrency();
  const [year, setYear] = useState(today().slice(0, 4));
  const [data, setData] = useState<{ months: string[]; rows: EarnRow[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { push } = useToast();
  useEffect(() => {
    api<{ months: string[]; rows: EarnRow[] }>(`/api/v1/staff/earnings?year=${year}`).then(setData).catch((e) => push(e.message, "error"));
  }, [year, push]);
  if (!data) return <Spinner />;
  const sum = (pick: (r: EarnRow) => string) => data.rows.reduce((n, r) => n + BigInt(pick(r)), 0n).toString();

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-28 max-w-full"><Select label="Year" value={year} onChange={(e) => setYear(e.target.value)}>
          {yearOptions().map((y) => <option key={y} value={y}>{y}</option>)}
        </Select></div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <StatCard label={`Paid to staff in ${year}`} value={payAmount(sum((r) => r.year.total), false, cur, true)} />
        <StatCard label="Paid to staff, all time" value={payAmount(sum((r) => r.allTime.total), false, cur, true)} />
        <StatCard label="Held for staff" value={payAmount(sum((r) => r.depositHeld), false, cur, true)} tone="amber" />
      </div>
      {data.rows.length > 0 && (
        <div className="space-y-2 sm:hidden">
          {data.rows.map((r) => (
            <button key={r.staff.id} type="button" onClick={() => setOpen(open === r.staff.id ? null : r.staff.id)}
              className={cn("block w-full rounded-lg border border-gray-200 bg-white p-2.5 text-left dark:border-night-750 dark:bg-night-850", !r.staff.active && "opacity-60")}>
              <span className="flex items-start justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                  <span className="truncate">{r.staff.name}</span>
                  <PayEye on={showPay(r.staff.id)} onClick={() => togglePay(r.staff.id)} />
                  <span className="text-xs text-gray-400">{open === r.staff.id ? "▴" : "▾"}</span>
                </span>
                <span className="font-semibold tabular-nums">{payAmount(r.year.total, showPay(r.staff.id), cur)}</span>
              </span>
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                Salary {payAmount(r.year.salary, showPay(r.staff.id), cur)}
                {" · "}Commission {payAmount(r.year.commission, showPay(r.staff.id), cur)}
                {" · "}Bonus {payAmount(r.year.bonus, showPay(r.staff.id), cur)}
              </span>
              <span className="mt-0.5 block text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                All time {payAmount(r.allTime.total, showPay(r.staff.id), cur)}
                {" · "}Held balance {payAmount(r.depositHeld, showPay(r.staff.id), cur)}
              </span>
            </button>
          ))}
        </div>
      )}
      <Card className={cn(data.rows.length > 0 && "hidden sm:block")}>
        {data.rows.length === 0 ? <Empty message="Nothing paid yet" /> : (
          <Table grid headers={["Staff", "Salary", "Commission", "Bonus", `Total ${year}`, "All time", "Held balance"]} rightAlign={[1, 2, 3, 4, 5, 6]} csv={`staff-earnings-${year}`}>
            {data.rows.map((r) => (
              <tr key={r.staff.id} className={cn("cursor-pointer", !r.staff.active && "opacity-60")} onClick={() => setOpen(open === r.staff.id ? null : r.staff.id)}>
                <td className="px-2.5 py-1.5 font-medium"><span className="inline-flex items-center gap-1">{r.staff.name}<PayEye on={showPay(r.staff.id)} onClick={() => togglePay(r.staff.id)} /></span> <span className="text-xs text-gray-400">{open === r.staff.id ? "▴" : "▾"}</span></td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.year.salary, showPay(r.staff.id), cur)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.year.commission, showPay(r.staff.id), cur)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.year.bonus, showPay(r.staff.id), cur)}</td>
                <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{payAmount(r.year.total, showPay(r.staff.id), cur)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.allTime.total, showPay(r.staff.id), cur)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.depositHeld, showPay(r.staff.id), cur)}</td>
              </tr>
            ))}
            <tr className="bg-gray-50 font-semibold dark:bg-night-800/60">
              <td className="px-2.5 py-1.5">Total</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(sum((r) => r.year.salary), false, cur)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(sum((r) => r.year.commission), false, cur)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(sum((r) => r.year.bonus), false, cur)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(sum((r) => r.year.total), false, cur)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(sum((r) => r.allTime.total), false, cur)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(sum((r) => r.depositHeld), false, cur)}</td>
            </tr>
          </Table>
        )}
      </Card>
      {open && (() => {
        const r = data.rows.find((x) => x.staff.id === open);
        if (!r) return null;
        return (
          <Card>
            <div className="mb-2 text-sm font-semibold">{`${r.staff.name} · ${year} by month`}</div>
            <Table grid headers={["Month", "Salary", "Commission", "Bonus", "Total"]} rightAlign={[1, 2, 3, 4]} csv={`earnings-${r.staff.name}-${year}`}>
              {data.months.map((m) => (
                <tr key={m} className={cn(BigInt(r.months[m].total) === 0n && "text-gray-400")}>
                  <td className="px-2.5 py-1.5">{monthName(m)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.months[m].salary, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.months[m].commission, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{payAmount(r.months[m].bonus, showPay(r.staff.id), cur)}</td>
                  <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{payAmount(r.months[m].total, showPay(r.staff.id), cur)}</td>
                </tr>
              ))}
            </Table>
          </Card>
        );
      })()}
      <p className="text-xs text-gray-500 dark:text-zinc-400">Salary is basic pay plus the no days off bonus, after days off and deductions, with the deposit counted (it is theirs). Bonus is profit bonuses and bonuses paid on their own. Tap a name for each month.</p>
    </>
  );
}

/** Boss Share: each month's net profit split among the partners set in Reports. Once a month
 *  is over its share is taken out of a wallet first (a withdrawal, not an expense); then what
 *  the partners leave can be given to staff as a profit bonus, into their held balances. */
function BossTab({ staff, wallets }: { staff: Staff[]; wallets: Wallet[] }) {
  const cur = useCurrency();
  const [month, setMonth] = useState(() => { const d = new Date(`${today().slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); });
  const year = month.slice(0, 4);
  const [data, setData] = useState<BossShare | null>(null);
  const [editing, setEditing] = useState<{ name: string; percent: string }[] | null>(null);
  const [taking, setTaking] = useState<{ m: BossMonth; walletId: string } | null>(null);
  const [giving, setGiving] = useState<{ m: BossMonth; amounts: Record<string, string> } | null>(null);
  const [undoing, setUndoing] = useState<BossMonth | null>(null);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const { hasPerm } = useAuth();
  const load = useCallback(() => {
    api<BossShare>(`/api/v1/staff/boss-share?year=${year}`).then(setData).catch((e) => push(e.message, "error"));
  }, [year, push]);
  useEffect(load, [load]);
  // Partners are the Reports' profit sharing setting, edited here too, so the owner need not leave Staff.
  async function savePartners() {
    if (!editing) return;
    setBusy(true);
    try {
      const current = await api<Record<string, unknown>>("/api/v1/reports/settings");
      const partners = editing.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), percent: num(p.percent) }));
      await api("/api/v1/reports/settings", { method: "PUT", body: { ...current, partners } });
      push("Saved");
      setEditing(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }
  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try { await fn(); push(ok); setTaking(null); setGiving(null); setUndoing(null); load(); }
    catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
    finally { setBusy(false); }
  }
  // The profit left after Boss Share, split evenly among active staff to start with.
  function openGive(m: BossMonth) {
    const rest = BigInt(m.left) - BigInt(m.bonusGiven);
    const each = staff.length ? rest / 100n / BigInt(staff.length) : 0n;
    setGiving({ m, amounts: Object.fromEntries(staff.map((st) => [st.id, each.toString()])) });
  }
  const editTotal = (editing ?? []).filter((p) => p.name.trim()).reduce((n, p) => n + num(p.percent), 0);
  if (!data) return <Spinner />;
  const giveTotal = giving ? Object.values(giving.amounts).reduce((n, v) => n + num(v), 0) : 0;
  const giveRoom = giving ? Number((BigInt(giving.m.left) - BigInt(giving.m.bonusGiven)) / 100n) : 0;
  const profit = data.months.reduce((n, m) => n + BigInt(m.netProfit), 0n).toString();

  return (
    <>
      <PageActions>
        {hasPerm("settings.manage") && <Button variant="secondary" onClick={() => setEditing(data.partners.length ? data.partners.map((p) => ({ name: p.name, percent: String(p.percent) })) : [{ name: "Boss", percent: "100" }])}>Boss &amp; partners</Button>}
      </PageActions>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40 max-w-full"><Input label="Month" type="month" value={month} max={today().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
        <p className="pb-2 text-xs text-gray-500 dark:text-zinc-400">Once a month, after the month ends</p>
      </div>
      {data.partners.length === 0 ? (
        <Card className="text-sm leading-relaxed">No boss or partners set yet. Tap Boss &amp; partners to add them with their %, then each one&apos;s share shows here.</Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <StatCard label={`Net profit ${year}`} value={fmtMoney(profit, cur)} tone={BigInt(profit) < 0n ? "red" : "green"} />
            {data.partners.map((p) => (
              <StatCard key={p.name} label={`${p.name} · ${p.percent}%`} value={fmtMoney(p.total, cur)} />
            ))}
          </div>
          {(() => {
            const m = data.months.find((x) => x.month === month);
            if (!m) return <Card className="text-sm">No figures for this month yet.</Card>;
            const shareTotal = m.shares.reduce((n, v) => n + BigInt(v), 0n);
            const rest = BigInt(m.left) - BigInt(m.bonusGiven);
            const status = m.taken ? "Taken" : !m.done ? "Month not over yet" : shareTotal > 0n ? "Ready to take" : "No profit to share";
            const walletName = wallets.find((w) => w.id === m.taken?.walletId)?.name;
            return (
              <Card className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{`Monthly Boss Share · ${monthName(m.month)} ${m.month.slice(0, 4)}`}</h3>
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{status}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div><div className="text-xs text-gray-500 dark:text-zinc-400">Net profit</div><div className="font-semibold tabular-nums">{fmtMoney(m.netProfit, cur)}</div></div>
                  <div><div className="text-xs text-gray-500 dark:text-zinc-400">Kept as capital</div><div className="font-semibold tabular-nums">{fmtMoney(m.reserve, cur)}</div></div>
                  <div><div className="text-xs text-gray-500 dark:text-zinc-400">Left for staff</div><div className="font-semibold tabular-nums">{fmtMoney(m.left, cur)}</div></div>
                </div>
                <div className="divide-y divide-gray-100 dark:divide-night-750">
                  {(m.taken?.shares?.length ? m.taken.shares : data.partners.map((partner, i) => ({ name: partner.name, percent: partner.percent, amount: m.shares[i] ?? "0" }))).map((partner) => (
                    <div key={partner.name} className="flex items-center justify-between gap-2 py-1 text-sm">
                      <span>{`${partner.name} · ${partner.percent}%`}</span>
                      <span className="font-semibold tabular-nums">{fmtMoney(partner.amount, cur)}</span>
                    </div>
                  ))}
                </div>
                {m.taken && <p className="text-xs text-gray-500 dark:text-zinc-400">{`Taken ${m.taken.createdAt.slice(0, 10)}${walletName ? ` · ${walletName}` : ""} · ${fmtMoney(m.taken.amount, cur)}`}</p>}
                <div className="flex flex-wrap gap-1.5">
                  {!m.taken && m.done && shareTotal > 0n && <Button size="sm" className="min-h-9" onClick={() => setTaking({ m, walletId: wallets[0]?.id ?? "" })}>Take share</Button>}
                  {m.taken && rest > 0n && staff.length > 0 && <Button size="sm" variant="secondary" className="min-h-9" onClick={() => openGive(m)}>Give bonus</Button>}
                  {m.taken && <Button size="sm" variant="ghost" className="min-h-9" onClick={() => setUndoing(m)}>Cancel Boss Share</Button>}
                </div>
              </Card>
            );
          })()}
          <h3 className="text-sm font-semibold">{`History · ${year}`}</h3>
          <div className="space-y-2 sm:hidden">
            {data.months.map((m) => {
              const shareTotal = m.shares.reduce((n, v) => n + BigInt(v), 0n);
              const rest = BigInt(m.left) - BigInt(m.bonusGiven);
              return (
                <div key={m.month} className="rounded-xl border border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-850">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{monthName(m.month)}</span>
                    <span className={cn("font-semibold tabular-nums", BigInt(m.netProfit) < 0n && "text-red-700/85 dark:text-red-300/80")}>{fmtMoney(m.netProfit)}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                    Kept as capital {fmtMoney(m.reserve)}
                    {data.partners.map((partner, i) => <span key={partner.name}>{` · ${partner.name} ${fmtMoney(m.shares[i] ?? "0")}`}</span>)}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-sm tabular-nums">
                      Left for staff {fmtMoney(m.left)}
                      {BigInt(m.bonusGiven) > 0n && <span className="ml-1 text-xs text-gray-500 dark:text-zinc-400">{`Given ${fmtMoney(m.bonusGiven)}`}</span>}
                    </span>
                    <span className="flex items-center gap-1">
                      {m.taken ? (
                        <button type="button" className="min-h-9 whitespace-nowrap rounded-lg border border-brand-300 bg-brand-50 px-2.5 text-xs font-medium text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300"
                          title="Taken out of the wallet. Tap to cancel it." onClick={() => setUndoing(m)}>Taken</button>
                      ) : m.done && shareTotal > 0n ? (
                        <Button size="sm" className="min-h-9" onClick={() => setTaking({ m, walletId: wallets[0]?.id ?? "" })}>Take share</Button>
                      ) : null}
                      {m.taken && rest > 0n && staff.length > 0 && <Button size="sm" variant="secondary" className="min-h-9" onClick={() => openGive(m)}>Give bonus</Button>}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <Card className="hidden sm:block">
            <Table grid headers={["Month", "Net profit", "Kept as capital", ...data.partners.map((p) => p.name), "Left for staff", ""]} rightAlign={[1, 2, ...data.partners.map((_, i) => i + 3), data.partners.length + 3]} csv={`boss-share-${year}`}>
              {data.months.map((m) => {
                const shareTotal = m.shares.reduce((n, v) => n + BigInt(v), 0n);
                const rest = BigInt(m.left) - BigInt(m.bonusGiven);
                return (
                  <tr key={m.month}>
                    <td className="px-2.5 py-1.5">{monthName(m.month)}</td>
                    <td className={cn("px-2.5 py-1.5 text-right tabular-nums", BigInt(m.netProfit) < 0n && "text-red-700/85 dark:text-red-300/80")}>{fmtMoney(m.netProfit)}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(m.reserve)}</td>
                    {m.shares.map((v, i) => <td key={i} className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{fmtMoney(v)}</td>)}
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(m.left)}
                      {BigInt(m.bonusGiven) > 0n && <div className="text-xs text-gray-500 dark:text-zinc-400">{`Given ${fmtMoney(m.bonusGiven)}`}</div>}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <div className="flex flex-wrap justify-end gap-1">
                        {m.taken ? (
                          <button type="button" className="min-h-9 whitespace-nowrap rounded-lg border border-brand-300 bg-brand-50 px-2.5 text-xs font-medium text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300"
                            title="Taken out of the wallet. Tap to cancel it." onClick={() => setUndoing(m)}>Taken</button>
                        ) : m.done && shareTotal > 0n ? (
                          <Button size="sm" onClick={() => setTaking({ m, walletId: wallets[0]?.id ?? "" })}>Take share</Button>
                        ) : null}
                        {m.taken && rest > 0n && staff.length > 0 && <Button size="sm" variant="secondary" onClick={() => openGive(m)}>Give bonus</Button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-gray-50 font-semibold dark:bg-night-800/60">
                <td className="px-2.5 py-1.5">Total</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(profit)}</td>
                <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(data.months.reduce((n, m) => n + BigInt(m.reserve), 0n).toString())}</td>
                {data.partners.map((p) => <td key={p.name} className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(p.total)}</td>)}
                <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(data.months.reduce((n, m) => n + BigInt(m.left), 0n).toString())}</td>
                <td />
              </tr>
            </Table>
          </Card>
          <p className="text-xs text-gray-500 dark:text-zinc-400">Net profit is the Reports figure (after expenses and staff salary). A month with a loss shares nothing. Once a month is over, take its share first (it leaves the wallet as a withdrawal, not an expense); then what the partners leave can go to staff as a profit bonus, into their held balance.</p>
        </>
      )}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Boss & partners"
        footer={<>
          <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          <Button disabled={busy || editTotal > 100.01} onClick={() => void savePartners()}>Save</Button>
        </>}>
        {editing && (
          <div className="space-y-2">
            {editing.map((p, i) => (
              <div key={i} className="flex items-end gap-2">
                <div className="min-w-0 flex-1"><Input label={i === 0 ? "Name" : ""} value={p.name} onChange={(e) => setEditing(editing.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></div>
                <div className="w-20 shrink-0"><Input label={i === 0 ? "%" : ""} inputMode="decimal" value={p.percent} onChange={(e) => setEditing(editing.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)))} /></div>
                <Button variant="ghost" className="min-h-9 min-w-9 shrink-0 px-2" aria-label="Remove" title="Remove" onClick={() => setEditing(editing.filter((_, j) => j !== i))}>✕</Button>
              </div>
            ))}
            {editing.length < 10 && <Button variant="ghost" onClick={() => setEditing([...editing, { name: "", percent: "" }])}>+ Add partner</Button>}
            <p className={cn("text-sm leading-relaxed tabular-nums", editTotal > 100.01 ? "text-red-600 dark:text-red-400" : "text-gray-500 dark:text-zinc-400")}>
              {`Total ${editTotal}% — at most 100% (all 0 for equal shares). What the partners do not take is left for staff bonus.`}
            </p>
            <p className="text-xs text-gray-500 dark:text-zinc-400">The same setting as profit sharing in Reports. Capital kept for next month is set there.</p>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(taking)} onClose={() => setTaking(null)} title={taking ? `Take Boss Share · ${monthName(taking.m.month)} ${taking.m.month.slice(0, 4)}` : "Take Boss Share"}
        footer={<>
          <Button variant="secondary" onClick={() => setTaking(null)}>Cancel</Button>
          <Button disabled={busy || !taking?.walletId} onClick={() => taking && void run(() => api("/api/v1/staff/boss-share/take", { method: "POST", body: { month: taking.m.month, walletId: taking.walletId } }), "Boss Share taken")}>Take share</Button>
        </>}>
        {taking && (
          <div className="space-y-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
              {data.partners.map((p, i) => (
                <Fragment key={p.name}><span>{`${p.name} · ${p.percent}%`}</span><span className="text-right font-semibold tabular-nums">{fmtMoney(taking.m.shares[i] ?? "0")}</span></Fragment>
              ))}
            </div>
            <Select label="Taken out of" value={taking.walletId} onChange={(e) => setTaking({ ...taking, walletId: e.target.value })}>
              {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
            <p className="text-xs text-gray-500 dark:text-zinc-400">It leaves the wallet as a withdrawal (Boss Share), not an expense, so the profit stays as it is.</p>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(giving)} onClose={() => setGiving(null)} title={giving ? `Profit bonus · ${monthName(giving.m.month)} ${giving.m.month.slice(0, 4)}` : "Profit bonus"}
        footer={<>
          <Button variant="secondary" onClick={() => setGiving(null)}>Cancel</Button>
          <Button disabled={busy || giveTotal <= 0 || giveTotal > giveRoom} onClick={() => giving && void run(() => api("/api/v1/staff/bonuses/profit", {
            method: "POST", body: { month: giving.m.month, amounts: Object.entries(giving.amounts).map(([staffId, amount]) => ({ staffId, amount })) },
          }), "Bonus given")}>Give</Button>
        </>}>
        {giving && (
          <div className="space-y-2">
            <p className="text-sm tabular-nums">{`Left after Boss Share: ${giveRoom.toLocaleString("en-US")} MMK`}</p>
            {staff.map((st) => (
              <div key={st.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">{st.name}</span>
                <div className="w-28 shrink-0"><Input inputMode="decimal" value={giving.amounts[st.id] ?? ""} onChange={(e) => setGiving({ ...giving, amounts: { ...giving.amounts, [st.id]: e.target.value } })} /></div>
              </div>
            ))}
            <p className={cn("text-sm tabular-nums", giveTotal > giveRoom ? "text-red-600 dark:text-red-400" : "text-gray-500 dark:text-zinc-400")}>{`Total ${giveTotal.toLocaleString("en-US")} MMK`}</p>
            <p className="text-xs text-gray-500 dark:text-zinc-400">Goes into each one&apos;s held balance, until withdrawn.</p>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(undoing)} onClose={() => setUndoing(null)} title="Cancel Boss Share"
        footer={<>
          <Button variant="secondary" onClick={() => setUndoing(null)}>Close</Button>
          <Button variant="danger" disabled={busy} onClick={() => undoing?.taken && void run(() => api(`/api/v1/staff/boss-share/${undoing.taken!.id}/void`, { method: "POST", body: { reason: "Boss Share cancelled" } }), "Cancelled")}>Cancel it</Button>
        </>}>
        <p className="text-sm">{undoing?.taken && `${monthName(undoing.month)} ${undoing.month.slice(0, 4)} · ${fmtMoney(undoing.taken.amount, cur)}`}</p>
        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">The money goes back into its wallet.</p>
      </Modal>
    </>
  );
}
