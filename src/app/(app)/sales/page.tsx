"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Printer, Search, ShieldCheck } from "lucide-react";
import { addDays, todayBusinessDate } from "@/lib/dates";
import { WarrantyCardDialog } from "@/components/WarrantyCard";
import { api } from "@/lib/client";
import { fmtMoney, fmtDateTime } from "@/lib/format";
import { Button, Card, Input, Modal, Spinner, Badge, Table, Empty, useToast } from "@/components/ui";
import { Paginated } from "@/components/Pager";
import { useAuth, useCurrency } from "@/components/AppShell";
import { type ReceiptData } from "@/components/SaleReceipt";
import { taxReceiptLabel } from "@/lib/saleReceiptText";
import { receiptForSale, SaleReprintDialog } from "@/components/SaleReprint";
import { PageHeader } from "@/components/PageHeader";

interface Sale {
  id: string; txnNo: string; date: string; total: string; paidAmount: string; profit: string;
  subtotal: string; discount: string;
  taxAmount?: string; taxRate?: number; taxName?: string | null; taxMode?: "EXCLUSIVE" | "INCLUSIVE" | null;
  paymentStatus: string; status: string; customerName?: string; cashierName?: string; createdAt: string;
  lines: {
    id: string; quantity: number; unitPrice: string; item: { name: string };
    warranty?: string | null; warrantyDays: number; warrantyCondition?: string | null; note?: string | null;
    imeis?: string[];
  }[];
}

export default function SalesPage() {
  const cur = useCurrency();
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [totals, setTotals] = useState({ amount: "0", profit: "0" });
  const [q, setQ] = useState("");
  // One day at a time, today first. A search looks across every day, so an old voucher is found.
  const [date, setDate] = useState(() => todayBusinessDate());
  const [cancelTarget, setCancelTarget] = useState<Sale | null>(null);
  const [reason, setReason] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [cardFor, setCardFor] = useState<ReceiptData | null>(null);
  const { push } = useToast();
  const { hasPerm, me } = useAuth();
  const router = useRouter();
  // The server sends 0 for profit to a cashier; show "—" rather than a profit of nothing.
  const showProfit = hasPerm("report.view") || hasPerm("item.manage");

  const load = useCallback(() => {
    const params = new URLSearchParams({ pageSize: "1000" });
    if (q.trim()) params.set("q", q.trim());
    else if (date) params.set("date", date);
    api<{ sales: Sale[]; totals: { amount: string; profit: string } }>(`/api/v1/sales?${params}`)
      .then((d) => { setSales(d.sales); setTotals(d.totals); })
      .catch((e) => push(e.message, "error"));
  }, [push, q, date]);
  useEffect(load, [load]);

  async function cancel() {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await api(`/api/v1/sales/${cancelTarget.id}/cancel`, { method: "POST", body: { reason } });
      push("Sale voided — stock and wallet reversed");
      setCancelTarget(null); setReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  function openReprint(s: Sale) {
    setReceipt(receiptFor(s));
  }

  const receiptFor = (s: Sale) => receiptForSale(s, me?.business);

  if (!sales) return <Spinner />;

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      {/* Search and the totals on one row, so the list starts high. */}
      <PageHeader
        title={<>Sale History</>}
        lead={
          <>
            <label className="relative min-w-0 basis-full sm:max-w-sm sm:flex-1 sm:basis-auto">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by transaction no" className="h-9 w-full rounded-lg border border-gray-300 bg-white px-3 pl-9 text-base outline-none focus:border-brand-500 dark:border-night-700 dark:bg-night-800 sm:text-sm" />
            </label>
            <div className={`flex shrink-0 items-center gap-1 ${q.trim() ? "opacity-40" : ""}`} title={q.trim() ? "Searching every day" : undefined}>
              <button type="button" aria-label="Day before" onClick={() => setDate((d) => addDays(d || todayBusinessDate(), -1))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-300 dark:border-night-700"><ChevronLeft size={16} /></button>
              <input type="date" aria-label="Day" value={date} max={todayBusinessDate()} onChange={(e) => setDate(e.target.value)} className="h-9 min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm dark:border-night-700 dark:bg-night-800" />
              <button type="button" aria-label="Next day" disabled={date >= todayBusinessDate()} onClick={() => setDate((d) => addDays(d, 1))} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-300 disabled:opacity-40 dark:border-night-700"><ChevronRight size={16} /></button>
              {date !== todayBusinessDate() && (
                <button type="button" onClick={() => setDate(todayBusinessDate())} className="flex h-9 shrink-0 items-center whitespace-nowrap rounded-lg px-2 text-sm font-medium text-brand-600 dark:text-brand-300 hover:underline">Today</button>
              )}
            </div>
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-gray-600 dark:text-zinc-300">
              <span className="whitespace-nowrap"><span>Total sales</span>: <b className="tabular-nums text-gray-900 dark:text-zinc-100">{fmtMoney(totals.amount, cur)}</b></span>
              {showProfit && <span className="whitespace-nowrap"><span>Total profit</span>: <b className={`tabular-nums ${BigInt(totals.profit) >= 0n ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>{fmtMoney(totals.profit, cur)}</b></span>}
            </span>
          </>
        }
      />

      {sales.length === 0 ? (
        <Card><Empty message={q.trim() ? "No sale matches that search" : "No sales on this day"} actionLabel={q.trim() ? "Clear search" : hasPerm("sale.create") ? "New sale" : undefined} onAction={() => (q.trim() ? setQ("") : router.push("/pos"))} /></Card>
      ) : (
        <Paginated rows={sales} resetKey={[q, date]}>{(pageRows) => (
        <Table headers={["Txn", "Date", "Customer", "Items", "Total", "Paid", "Profit", "Status", ""]} rightAlign={[4, 5, 6]}>
          {pageRows.map((s) => (
            <tr key={s.id} className={s.status === "CANCELLED" ? "opacity-50" : ""}>
              <td className="px-3 py-1.5 text-xs">{s.txnNo}</td>
              <td className="px-3 py-1.5 text-xs">{fmtDateTime(s.createdAt)}</td>
              <td className="px-3 py-1.5">{s.customerName ?? "Walk-in"}</td>
              <td className="px-3 py-1.5 text-xs">
                <button type="button" className="inline-flex min-h-9 items-center whitespace-nowrap tabular-nums text-brand-600 dark:text-brand-300 hover:underline" onClick={() => setExpanded(expanded === s.id ? null : s.id)}>
                  {`${s.lines.length} item type${s.lines.length === 1 ? "" : "s"} · ${s.lines.reduce((n, l) => n + l.quantity, 0)} units`}
                </button>
                {expanded === s.id && (
                  <ul className="mt-1 space-y-0.5 text-gray-500 dark:text-zinc-400">
                    {s.lines.map((l) => (
                      <li key={l.id}>
                        {l.item.name} × {l.quantity} {BigInt(l.unitPrice) === 0n ? <b className="text-pink-600 dark:text-pink-400">FOC</b> : <>@ {fmtMoney(l.unitPrice)}</>}
                        {l.warranty && <span className="ml-1 whitespace-nowrap text-brand-600 dark:text-brand-300">· {l.warranty}</span>}
                        {l.note && <span className="ml-1 text-gray-400">· {l.note}</span>}
                      </li>
                    ))}
                    {s.taxAmount && BigInt(s.taxAmount) > 0n && (
                      <li>
                        {taxReceiptLabel(s.taxName, s.taxRate, s.taxMode)}: <b className="tabular-nums">{fmtMoney(s.taxAmount)}</b>
                      </li>
                    )}
                  </ul>
                )}
              </td>
              <td className="px-3 py-1.5 text-right font-medium tabular-nums">{fmtMoney(s.total)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(s.paidAmount)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums text-brand-600 dark:text-brand-300">{showProfit ? fmtMoney(s.profit) : "—"}</td>
              <td className="px-3 py-1.5"><Badge status={s.status === "CANCELLED" ? "VOID" : s.paymentStatus} /></td>
              <td className="px-3 py-1.5">
                <div className="flex flex-nowrap items-center justify-end gap-1 text-xs font-medium">
                  {s.status === "COMPLETED" && (
                    <button type="button" className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-gray-600 hover:text-brand-700 dark:text-zinc-300 dark:hover:text-brand-300" onClick={() => openReprint(s)}>
                      <Printer size={13} />Reprint
                    </button>
                  )}
                  {s.status === "COMPLETED" && s.lines.some((l) => l.warranty && l.warrantyDays > 0) && (
                    <button type="button" className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-gray-600 hover:text-brand-700 dark:text-zinc-300 dark:hover:text-brand-300" onClick={() => setCardFor(receiptFor(s))}>
                      <ShieldCheck size={13} />Warranty
                    </button>
                  )}
                  {s.status === "COMPLETED" && hasPerm("sale.cancel") && (
                    <button type="button" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-md px-1.5 text-red-600 dark:text-red-400 hover:underline" onClick={() => setCancelTarget(s)}>Void</button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </Table>
        )}</Paginated>
      )}

      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`Void ${cancelTarget?.txnNo}`} footer={<>
          <Button variant="secondary" onClick={() => setCancelTarget(null)}>Close</Button>
          <Button variant="danger" onClick={cancel} disabled={busy || reason.trim().length < 3}>Void sale</Button>
        </>}>
        <div className="space-y-2">
          <p className="text-sm text-gray-600 dark:text-zinc-300">
            Stock returns to inventory and any wallet receipt is reversed. This is logged.
          </p>
          <Input label="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </Modal>

      <WarrantyCardDialog receipt={cardFor} onClose={() => setCardFor(null)} />

      <SaleReprintDialog receipt={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}
