"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, Settings2 } from "lucide-react";
import { api } from "@/lib/client";
import { fmtBusinessDay, fmtMoney } from "@/lib/format";
import { Button, Card, Input, Modal, Spinner, cn, exportButtonClass, useToast } from "@/components/ui";
import { todayBusinessDate } from "@/lib/dates";
import { useAuth } from "@/components/AppShell";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import type { DayCounts } from "@/lib/offDays";
import { summarySections, summaryStatement } from "@/lib/reportSummary";

type Kind = "day" | "month" | "year" | "range";
type Money = string;
type Sec = "sales" | "service" | "topup" | "general";
interface Cols { sales: Money; service: Money; topup: Money; other: Money; total: Money }
interface Margin { income: Money; cost: Money; profit: Money; percent: number | null }
interface Row {
  period: string; inc: Cols; exp: Cols; salary: Money;
  /** Tax collected on sales in the period (minor units). Not income, not in profit. */
  taxCollected?: Money;
  margin: { sales: Margin; service: Margin; topup: Margin; all: Margin };
}
interface Settings {
  salaryCategories: string[]; showShares: boolean; generalExpenseTo: Sec; generalExpenseCategories: string[];
  reserve: { mode: "percent" | "amount"; value: number }; partners: { name: string; percent: number }[];
  stockCategoryIds: string[];
  stockIn: { download: boolean; sheet: boolean };
  stockColumns: "auto" | "brand" | "category";
}
interface Report {
  groupBy: "day" | "month";
  /** The parts this shop runs; the others have no column. */
  shown: { sales: boolean; service: boolean; topup: boolean };
  rows: Row[];
  totals: Row;
  /** What makes up Other income, per period and for "Total". */
  otherIncomeBy?: Record<string, { label: string; amount: Money }[]>;
  serviceBy?: Record<string, { date: string; label: string; amount: Money }[]>;
  repairParts?: "stock" | "job";
  days?: OffDayReport;
}
interface OffDayReport {
  period: DayCounts;
  year: DayCounts & { year: string };
}
const big = (m: Money) => BigInt(m);
const today = () => todayBusinessDate();
const tone = (m: Money) => (big(m) < 0n ? "text-red-600 dark:text-red-400" : "text-brand-600 dark:text-brand-300");
const field = "min-h-9 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-base outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 sm:text-sm";

function shift(kind: Kind, value: string, by: number): string {
  if (kind === "year") return String(Number(value) + by);
  if (kind === "month") {
    const [y, m] = value.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
  }
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}


export default function ReportsPage() {
  const { hasPerm } = useAuth();
  const owner = hasPerm("settings.manage");
  const [kind, setKind] = useState<Kind>("month");
  // The period whose Other income is opened, to see what it is made of.
  const [otherFor, setOtherFor] = useState<string | null>(null);
  const [serviceFor, setServiceFor] = useState<string | null>(null);
  const [value, setValue] = useState(() => today().slice(0, 7));
  const [from, setFrom] = useState(() => today().slice(0, 8) + "01");
  const [to, setTo] = useState(today);
  // The report and the query it answers, so a newer pick shows as loading.
  const [loaded, setLoaded] = useState<{ query: string; report?: Report; error?: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const query = useMemo(() => {
    const p = new URLSearchParams({ period: kind });
    if (kind === "range") { p.set("from", from); p.set("to", to); } else p.set("date", value);
    return p.toString();
  }, [kind, value, from, to]);

  const load = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    let current = true;
    api<Report>(`/api/v1/reports/full?${query}`)
      .then((report) => { if (current) setLoaded({ query, report }); })
      .catch((e: unknown) => { if (current) setLoaded({ query, error: e instanceof Error ? e.message : "Failed" }); });
    return () => { current = false; };
  }, [query, revision]);
  const current = loaded?.query === query ? loaded : null;
  const report = current?.report;
  const loading = !current;

  function pick(k: Kind) {
    const t = today();
    setKind(k);
    if (k === "day") setValue(t);
    if (k === "month") setValue(t.slice(0, 7));
    if (k === "year") setValue(t.slice(0, 4));
  }

  const years = Array.from({ length: 6 }, (_, i) => String(Number(today().slice(0, 4)) - i));
  const t = report?.totals;
  const parts = summarySections.filter(([k]) => report?.shown[k]);
  const marginParts = ([["sales", "Sales"], ["service", "Service"], ["topup", "Top-up"]] as const).filter(([k]) => report?.shown[k]);
  const otherRow = otherFor === "Total" ? t : report?.rows.find((row) => row.period === otherFor);
  const otherLines = otherFor ? report?.otherIncomeBy?.[otherFor] ?? [] : [];
  const isQuiet = (row: Row) => big(row.inc.total) === 0n && summaryStatement(row).expense === 0n;
  const rows = report?.groupBy === "day" && report.rows.length > 1
    ? report.rows.filter((row) => !isQuiet(row))
    : report?.rows ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <PageHeader
        title={<>Reports</>}
        lead={
          <>
          <div className="inline-flex max-w-full overflow-x-auto rounded-lg border border-gray-200 bg-white p-0.5 dark:border-night-750 dark:bg-night-850" role="tablist" aria-label="Report period">
            {([["day", "Day"], ["month", "Month"], ["year", "Year"], ["range", "Custom"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => pick(k)}
                className={cn("min-h-9 shrink-0 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium sm:px-3 sm:text-sm", kind === k ? "bg-brand-600 text-white" : "text-gray-600 hover:bg-gray-100 dark:text-zinc-300 dark:hover:bg-night-800")}>
                {label}
              </button>
            ))}
          </div>
          {kind !== "range" ? (
            <div className="flex min-w-0 items-center gap-1">
              <Button variant="ghost" className="min-h-9 min-w-9 shrink-0 px-2" aria-label="Previous" onClick={() => setValue(shift(kind, value, -1))}>‹</Button>
              {kind === "day" && <input type="date" value={value} onChange={(e) => e.target.value && setValue(e.target.value)} className={field} />}
              {kind === "month" && <input type="month" value={value} onChange={(e) => e.target.value && setValue(e.target.value)} className={field} />}
              {kind === "year" && (
                <select value={value} onChange={(e) => setValue(e.target.value)} className={field}>
                  {(years.includes(value) ? years : [value, ...years]).map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              )}
              <Button variant="ghost" className="min-h-9 min-w-9 shrink-0 px-2" aria-label="Next" onClick={() => setValue(shift(kind, value, 1))}>›</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          )}
          {loading && <span className="whitespace-nowrap text-xs text-gray-400 dark:text-zinc-500">Loading…</span>}
          </>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {hasPerm("report.export") && (
            <>
              <a href={`/api/v1/reports/xlsx?${query}&format=standard`} className={exportButtonClass}>
                <FileSpreadsheet size={16} />Standard Excel report
              </a>
              <a href={`/api/v1/reports/csv?${query}`} className={exportButtonClass}>Custom CSV</a>
            </>
          )}
          {owner && <Button variant="secondary" className="min-h-9 min-w-9 px-2" aria-label="Report settings" title="Report settings" onClick={() => setSettingsOpen(true)}><Settings2 size={16} /></Button>}
        </div>
      </PageHeader>

      {current?.error ? (
        <Card><p role="alert" className="text-sm text-red-700 dark:text-red-300">{current.error}</p></Card>
      ) : !report || !t ? <Spinner /> : (
        <>
          <Card>
            <h3 className="mb-2 text-sm font-semibold">{report.groupBy === "day" ? "Daily summary" : "Monthly summary"}</h3>
            <div className="max-w-full overflow-x-auto rounded-lg border border-gray-200 dark:border-night-750">
              {/* Fits the page on a computer: small type, headings that wrap, tight cells. */}
              <table className="w-full min-w-max text-xs lg:min-w-0">
                <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-night-900 dark:text-zinc-400">
                  <tr>
                    <th />
                    <th colSpan={parts.length + 2} className="border-l border-gray-200 px-1.5 pt-1.5 text-center font-semibold uppercase tracking-wide text-brand-700 dark:border-night-750 dark:text-brand-300">Income</th>
                    <th colSpan={parts.length + 3} className="border-l border-gray-200 px-1.5 pt-1.5 text-center font-semibold uppercase tracking-wide text-red-700 dark:border-night-750 dark:text-red-400">Expense</th>
                    <th className="border-l border-gray-200 dark:border-night-750" />
                  </tr>
                  <tr className="border-b border-gray-200 dark:border-night-750">
                    {[report.groupBy === "day" ? "Date" : "Month", ...parts.map(([, l]) => l), "Other income", "Total income", ...parts.map(([, , cost]) => cost), "Bill expenses", "Other expense", "Total expense", "Net profit / loss"].map((h, i, all) => (
                      <th key={i} className={cn("px-1.5 py-1.5 align-bottom font-medium leading-tight", i > 0 && "text-right", (i === 1 || i === parts.length + 3 || i === all.length - 1) && "border-l border-gray-200 dark:border-night-750")}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white dark:divide-night-750 dark:bg-night-850">
                  {[...rows, { ...t, period: "Total" }].map((r) => {
                    const total = r.period === "Total";
                    const sums = summaryStatement(r);
                    const empty = !total && isQuiet(r);
                    const cells = [...parts.map(([k]) => r.inc[k]), sums.otherIncome, r.inc.total, ...parts.map(([k]) => r.exp[k]), sums.billExpense, sums.otherExpense, sums.expense];
                    const half = parts.length + 2;
                    return (
                      <tr key={r.period} className={cn(total && "bg-gray-50 font-semibold dark:bg-night-800/60", empty && "text-gray-400")}>
                        <td className="whitespace-nowrap px-1.5 py-1.5">
                          {report.groupBy === "day" && !total ? fmtBusinessDay(r.period, false) : r.period}
                        </td>
                        {cells.map((v, i) => {
                          const tappable = i === parts.length && ((report.otherIncomeBy?.[r.period]?.length ?? 0) > 0 || big(r.inc.topup) !== 0n);
                          // The Service income cell opens the repair payments behind it.
                          const serviceCell = parts[i]?.[0] === "service" && (report.serviceBy?.[r.period]?.length ?? 0) > 0;
                          const link = "whitespace-nowrap tabular-nums text-brand-600 underline decoration-dotted underline-offset-2 dark:text-brand-300";
                          return (
                            <td key={i} className={cn("px-1.5 py-1.5 text-right tabular-nums", (i === 0 || i === half) && "border-l border-gray-100 dark:border-night-750", (i === half - 1 || i === half + parts.length + 2) && "font-semibold")}>
                              {tappable
                                ? <button type="button" className={link} onClick={() => setOtherFor(r.period)}>{fmtMoney(v)}</button>
                                : serviceCell
                                  ? <button type="button" className={link} onClick={() => setServiceFor(r.period)}>{fmtMoney(v)}</button>
                                  : fmtMoney(v)}
                            </td>
                          );
                        })}
                        <td className={cn("border-l border-gray-100 px-1.5 py-1.5 text-right font-semibold tabular-nums dark:border-night-750", !empty && tone(sums.net.toString()))}>{fmtMoney(sums.net)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {t.taxCollected && big(t.taxCollected) > 0n && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm">
                <span className="text-gray-600 dark:text-zinc-300">ကောက်ခံထားသော အခွန်</span>
                <b className="tabular-nums">{fmtMoney(t.taxCollected)}</b>
              </div>
            )}
          </Card>

          {report.days && <OffDaySummary days={report.days} />}

          <GrossMargin report={report} visibleRows={rows} parts={marginParts} />

          {owner && (
            <Link href="/settings#sheets" className="no-print flex min-h-11 items-center justify-between gap-2.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm hover:border-brand-400 dark:border-night-750 dark:bg-night-850 dark:hover:border-brand-500">
              <span className="flex items-center gap-2"><FileSpreadsheet size={18} className="text-brand-600 dark:text-brand-300" />Google Sheet sync</span>
              <span className="shrink-0 whitespace-nowrap font-medium text-brand-600 dark:text-brand-300">Settings →</span>
            </Link>
          )}
        </>
      )}

      <Modal open={Boolean(otherFor)} onClose={() => setOtherFor(null)} title={`Other income · ${otherFor === "Total" ? "Total" : otherFor ?? ""}`} footer={<Button variant="secondary" onClick={() => setOtherFor(null)}>Close</Button>}>
        <ul className="divide-y divide-gray-100 text-sm dark:divide-night-750">
          {otherRow && big(otherRow.inc.topup) !== 0n && (
            <li className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0">Top-up</span><b className="tabular-nums">{fmtMoney(otherRow.inc.topup)}</b>
            </li>
          )}
          {!(otherRow && big(otherRow.inc.topup) !== 0n) && otherLines.length === 0 && (
            <li className="py-3 text-center text-xs text-gray-500 dark:text-zinc-400">No other income in this period</li>
          )}
          {otherLines.map((l) => (
            <li key={l.label} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0 break-words">{l.label}</span><b className="tabular-nums">{fmtMoney(l.amount)}</b>
            </li>
          ))}
        </ul>
      </Modal>

      <Modal open={Boolean(serviceFor)} onClose={() => setServiceFor(null)} title={`Service · ${serviceFor ?? ""}`} footer={<Button variant="secondary" onClick={() => setServiceFor(null)}>Close</Button>}>
        <ul className="divide-y divide-gray-100 text-sm dark:divide-night-750">
          {(serviceFor ? report?.serviceBy?.[serviceFor] ?? [] : []).length === 0 && (
            <li className="py-3 text-center text-xs text-gray-500 dark:text-zinc-400">No service payments in this period</li>
          )}
          {(serviceFor ? report?.serviceBy?.[serviceFor] ?? [] : []).map((l, i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-1.5">
              <span className="min-w-0">
                {serviceFor && serviceFor.length !== 10 && <span className="mr-2 text-xs text-gray-500 dark:text-zinc-400">{fmtBusinessDay(l.date, false)}</span>}
                {l.label}
              </span>
              <b className={cn("shrink-0 tabular-nums", big(l.amount) < 0n && "text-red-600 dark:text-red-400")}>{fmtMoney(l.amount)}</b>
            </li>
          ))}
        </ul>
      </Modal>

      {owner && <ReportSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} onSaved={load} shown={report?.shown ?? { sales: true, service: true, topup: true }} />}
    </div>
  );
}

function OffDaySummary({ days }: { days: OffDayReport }) {
  const stat = (label: string, n: number, cls = "") => (
    <span className="whitespace-nowrap"><span className="text-gray-500 dark:text-zinc-400">{label}</span> <b className={cn("tabular-nums", cls)}>{n}</b></span>
  );
  return (
    <Card>
      <h3 className="text-sm font-semibold">Off days</h3>
      <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span className="w-full text-xs font-medium text-gray-500 dark:text-zinc-400">{"This period"}</span>
          {stat("Open days", days.period.open)}
          {stat("Off day", days.period.off)}
          {days.period.none > 0 && stat("No records", days.period.none, "text-amber-600 dark:text-amber-400")}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span className="w-full text-xs font-medium text-gray-500 dark:text-zinc-400">{days.year.year}</span>
          {stat("Open days", days.year.open)}
          {stat("Off day", days.year.off)}
          {days.year.none > 0 && stat("No records", days.year.none, "text-amber-600 dark:text-amber-400")}
        </div>
      </div>
    </Card>
  );
}

const pct = (m: Margin) => (m.percent === null ? "—" : `${m.percent.toFixed(1)}%`);

/** Gross margin of each part of the shop: income less what the goods or work directly cost,
 *  before rent, salary and other general expenses. How repair parts are costed (Settings →
 *  Repairs) says how to read Service: bought into stock, they count when bought, so the
 *  month is the unit that means something; bought per job, they count on the day paid. */
function GrossMargin({ report, visibleRows, parts }: { report: Report; visibleRows: Row[]; parts: readonly (readonly [Exclude<Sec, "general">, string])[] }) {
  const rows = [...visibleRows, { ...report.totals, period: "Total" }];
  const byDay = report.groupBy === "day";
  const stockParts = (report.repairParts ?? "stock") === "stock" && report.shown.service;
  return (
    <Card>
      <h3 className="mb-1 text-sm font-semibold">{"Gross margin"}</h3>
      <p className="mb-2 text-xs leading-relaxed text-gray-500 dark:text-zinc-400">{"Income less what the goods or work directly cost. Rent, salary and other general expenses are not taken off."}</p>
      <div className="max-w-full overflow-x-auto rounded-lg border border-gray-200 dark:border-night-750">
        <table className="w-full min-w-max text-xs lg:min-w-0">
          <thead className="bg-gray-50 text-[11px] text-gray-500 dark:bg-night-900 dark:text-zinc-400">
            <tr>
              <th />
              {[...parts.map(([, l]) => l), "All"].map((l) => (
                <th key={l} colSpan={3} className="border-l border-gray-200 px-1.5 pt-1.5 text-center font-semibold uppercase tracking-wide dark:border-night-750">{l}</th>
              ))}
            </tr>
            <tr className="border-b border-gray-200 dark:border-night-750">
              <th className="px-1.5 py-1.5 text-left font-medium">{byDay ? "Date" : "Month"}</th>
              {[...parts, ["all", "All"] as const].flatMap(([k]) => [
                <th key={`${k}c`} className="border-l border-gray-200 px-1.5 py-1.5 text-right font-medium dark:border-night-750">{"Direct cost"}</th>,
                <th key={`${k}p`} className="px-1.5 py-1.5 text-right font-medium">{"Gross profit"}</th>,
                <th key={`${k}m`} className="px-1.5 py-1.5 text-right font-medium">{"Margin %"}</th>,
              ])}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 bg-white dark:divide-night-750 dark:bg-night-850">
            {rows.map((r) => {
              const total = r.period === "Total";
              return (
                <tr key={r.period} className={cn(total && "bg-gray-50 font-semibold dark:bg-night-800/60")}>
                  <td className="whitespace-nowrap px-1.5 py-1.5">{byDay && !total ? fmtBusinessDay(r.period, false) : r.period}</td>
                  {[...parts.map(([k]) => r.margin[k]), r.margin.all].flatMap((m, i) => [
                    <td key={`${i}c`} className="border-l border-gray-100 px-1.5 py-1.5 text-right tabular-nums dark:border-night-750">{fmtMoney(m.cost)}</td>,
                    <td key={`${i}p`} className={cn("px-1.5 py-1.5 text-right tabular-nums", big(m.income) > 0n && tone(m.profit))}>{fmtMoney(m.profit)}</td>,
                    <td key={`${i}m`} className={cn("px-1.5 py-1.5 text-right font-semibold tabular-nums", m.percent !== null && m.percent < 0 && "text-red-600 dark:text-red-400")}>{pct(m)}</td>,
                  ])}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-gray-500 dark:text-zinc-400">
        {stockParts && <li>{"Repair parts count on the day they are bought (Settings → Repairs: Instock). A month that stocks up shows a lower Service margin, the next a higher one."}</li>}
        {!stockParts && report.shown.service && <li>{"Repair parts count on the day the job is paid (Settings → Repairs: Not instock)."}</li>}
        {stockParts && byDay && <li>{"Day by day the margin swings with what was bought that day; read it by Month or Year."}</li>}
        {report.shown.sales && <li>{"Daily Sale Income typed as a day's total has no cost behind it unless the stock bought is put into expense, so its margin shows too high."}</li>}
      </ul>
    </Card>
  );
}

/** Where general expenses go, and the stock categories. Owner only.
 *  Both lists are the shop's own: general expense categories it names itself, and stock
 *  categories taken from its item categories. Nothing is preset for one shop. */
function ReportSettingsModal({ open, onClose, onSaved, shown }: { open: boolean; onClose: () => void; onSaved: () => void; shown: Report["shown"] }) {
  const { push } = useToast();
  const [itemCats, setItemCats] = useState<{ id: string; name: string; parentId: string | null }[]>([]);
  const [cfg, setCfg] = useState<Settings | null>(null);
  // Rows of the general-expense list; origin is the category name a row started as, so a
  // rename renames the category itself and old entries keep matching.
  const [rows, setRows] = useState<{ name: string; origin?: string; originId?: string }[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    Promise.all([
      api<{ categories: { id: string; name: string; parentId: string | null }[] }>("/api/v1/item-meta"),
      api<Settings>("/api/v1/reports/settings"),
      api<{ id: string; name: string; systemKey: string | null }[]>("/api/v1/categories?type=EXPENSE").catch(() => []),
    ]).then(([meta, c, expenseCats]) => {
      setItemCats(meta.categories);
      setCfg({ ...c, generalExpenseCategories: c.generalExpenseCategories ?? [] });
      // No list saved yet: start from the shop's own expense categories (the standard
      // daily ones are not general expenses), so saving changes nothing until edited.
      const own = expenseCats.filter((x) => !x.systemKey).map((x) => x.name);
      const list = c.generalExpenseCategories?.length ? c.generalExpenseCategories : own;
      setRows(list.map((name) => {
        const found = expenseCats.find((x) => !x.systemKey && x.name.toLowerCase() === name.toLowerCase());
        return { name, origin: found?.name, originId: found?.id };
      }));
      setDraft("");
    }).catch((e) => push(e.message, "error"));
  }, [open, push]);

  async function save() {
    if (!cfg) return;
    const names = [...new Map(rows.map((r) => r.name.trim()).filter(Boolean).map((n) => [n.toLowerCase(), n])).values()];
    setBusy(true);
    try {
      // New names become real expense categories the shop can pick when recording;
      // renamed rows rename their category.
      for (const r of rows) {
        const name = r.name.trim();
        if (!name) continue;
        if (!r.origin) await api("/api/v1/categories", { method: "POST", body: { type: "EXPENSE", name } });
        else if (r.originId && r.origin !== name) await api("/api/v1/categories", { method: "PATCH", body: { id: r.originId, name } });
      }
      await api("/api/v1/reports/settings", {
        method: "PUT",
        body: { ...cfg, generalExpenseCategories: names },
      });
      push("Report settings saved");
      onSaved();
      onClose();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (list: string[], x: string, on: boolean) => (on ? [...list, x] : list.filter((y) => y !== x));
  const topCats = itemCats.filter((c) => !c.parentId);
  const subsOf = (id: string) => itemCats.filter((c) => c.parentId === id);
  const move = (i: number, by: number) => setRows((cur) => {
    const next = [...cur];
    const [row] = next.splice(i, 1);
    next.splice(i + by, 0, row);
    return next;
  });
  const addDraft = () => {
    const name = draft.trim();
    if (!name || rows.some((r) => r.name.trim().toLowerCase() === name.toLowerCase())) return;
    setRows([...rows, { name }]);
    setDraft("");
  };

  return (
    <Modal open={open} onClose={onClose} title="Report settings" footer={cfg ? <><Button variant="ghost" onClick={onClose}>မလုပ်တော့ပါ</Button><Button disabled={busy} onClick={save}>သိမ်းမည်</Button></> : undefined}>
      {!cfg ? <Spinner /> : (
        <div className="space-y-4">
          <section>
            <div className="mb-1 text-sm font-semibold">1. အထွေထွေ အသုံးစရိတ် ထည့်မည့်အပိုင်း</div>
            <p className="mb-2 text-xs text-gray-500 dark:text-zinc-400">နေ့စဉ် အထွေထွေ ထွက်ငွေ နှင့် ကိုယ်ပိုင် ထွက်ငွေ အမျိုးအစားများ (ဆိုင်ခန်းခ၊ မီးဖိုး…)။ ဆိုင်အလိုက် ကိုယ်တိုင် ပြင်နိုင်ပါတယ်။</p>
            <select value={cfg.generalExpenseTo} onChange={(e) => setCfg({ ...cfg, generalExpenseTo: e.target.value as Sec })} className={cn(field, "w-full")}>
              {shown.service && <option value="service">Service</option>}
              {shown.sales && <option value="sales">Sales</option>}
              {shown.topup && <option value="topup">Top-up</option>}
              <option value="general">အခြား ထွက်ငွေ</option>
            </select>
            <div className="mb-1 mt-3 text-xs font-medium text-gray-600 dark:text-zinc-400">အထွေထွေ ထွက်ငွေ အမျိုးအစားများ</div>
            <div className="space-y-1">
              {rows.length === 0 && <p className="text-xs text-gray-400">စာရင်း မရှိသေးပါ — ထွက်ငွေ အမျိုးအစား အားလုံး အထွေထွေအဖြစ် တွက်ပါမယ်။</p>}
              {rows.map((r, i) => (
                <div key={i} className="flex items-center gap-1">
                  <input aria-label={`အမျိုးအစား ${i + 1}`} value={r.name}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    className={cn(field, "min-w-0 flex-1")} />
                  <Button size="sm" variant="ghost" className="min-h-9 px-2" disabled={i === 0} aria-label="အပေါ်ရွှေ့မည်" onClick={() => move(i, -1)}>↑</Button>
                  <Button size="sm" variant="ghost" className="min-h-9 px-2" disabled={i === rows.length - 1} aria-label="အောက်ရွှေ့မည်" onClick={() => move(i, 1)}>↓</Button>
                  <Button size="sm" variant="ghost" className="min-h-9 px-2 text-red-600 dark:text-red-400" aria-label="ဖျက်မည်" onClick={() => setRows(rows.filter((_, j) => j !== i))}>ဖျက်</Button>
                </div>
              ))}
              <div className="flex items-center gap-1">
                <input aria-label="အမျိုးအစား အသစ်" value={draft} placeholder="ဥပမာ ဆိုင်ခန်းခ"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addDraft(); } }}
                  className={cn(field, "min-w-0 flex-1")} />
                <Button size="sm" variant="secondary" className="min-h-9" disabled={!draft.trim()} onClick={addDraft}>ထည့်မည်</Button>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <div className="text-sm font-semibold">2. Stock Sheet</div>
            <p className="text-xs text-gray-500 dark:text-zinc-400">အောက်တွင် အမှန်ခြစ်ထားသော ပစ္စည်းအမျိုးအစားများ၏ လက်ရှိ Stock ကို file ထဲတွင် Sheet သီးသန့်အဖြစ် ထည့်မည်။ ဒီစာမျက်နှာတွင် မပြပါ။</p>
            <div>
              <div className="mb-1 text-xs font-medium text-gray-600 dark:text-zinc-400">ထည့်မည့်နေရာ</div>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm leading-snug">
                  <input type="checkbox" className="size-5 shrink-0 sm:size-4" checked={cfg.stockIn.download} onChange={(e) => setCfg({ ...cfg, stockIn: { ...cfg.stockIn, download: e.target.checked } })} />
                  Download (CSV / Excel)
                </label>
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm leading-snug">
                  <input type="checkbox" className="size-5 shrink-0 sm:size-4" checked={cfg.stockIn.sheet} onChange={(e) => setCfg({ ...cfg, stockIn: { ...cfg.stockIn, sheet: e.target.checked } })} />
                  Google Sheet
                </label>
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600 dark:text-zinc-400">ကော်လံများ</span>
              <select value={cfg.stockColumns} onChange={(e) => setCfg({ ...cfg, stockColumns: e.target.value as Settings["stockColumns"] })} className={cn(field, "w-full")}>
                <option value="auto">အလိုအလျောက် (ဖုန်းဆိုင်ဆိုလျှင် Brand အလိုက်)</option>
                <option value="brand">Brand အလိုက် (ပစ္စည်းအမည်မှ ဖတ်မည်)</option>
                <option value="category">ပစ္စည်းအမျိုးအစားအလိုက်</option>
              </select>
            </label>
            <div className="mb-1 text-xs font-medium text-gray-600 dark:text-zinc-400">ပစ္စည်းအမျိုးအစားများ (Sub-category များ ပါဝင်သည်)</div>
            <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-lg border border-gray-200 p-2 dark:border-night-750">
              {topCats.length === 0 && <p className="text-xs text-gray-400">ပစ္စည်းအမျိုးအစား မရှိသေးပါ</p>}
              {topCats.map((c) => (
                <div key={c.id}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm leading-snug">
                    <input type="checkbox" className="size-5 shrink-0 sm:size-4" checked={cfg.stockCategoryIds.includes(c.id)} onChange={(e) => setCfg({ ...cfg, stockCategoryIds: toggle(cfg.stockCategoryIds, c.id, e.target.checked) })} />
                    {c.name}
                  </label>
                  {subsOf(c.id).map((sub) => (
                    <label key={sub.id} className="flex min-h-9 cursor-pointer items-center gap-2 pl-6 text-sm leading-snug text-gray-600 dark:text-zinc-300">
                      <input type="checkbox" className="size-5 shrink-0 sm:size-4" disabled={cfg.stockCategoryIds.includes(c.id)}
                        checked={cfg.stockCategoryIds.includes(c.id) || cfg.stockCategoryIds.includes(sub.id)}
                        onChange={(e) => setCfg({ ...cfg, stockCategoryIds: toggle(cfg.stockCategoryIds, sub.id, e.target.checked) })} />
                      {sub.name}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
