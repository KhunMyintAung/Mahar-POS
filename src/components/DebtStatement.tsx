"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { Modal, Spinner, Table, Empty, StatCard, cn, useToast } from "@/components/ui";

/** One debt record as the receivables/payables lists send it. */
export interface DebtRecord {
  id: string; txnNo: string; originalAmount: string; paidAmount: string; remainingAmount: string;
  status: string; creditDate?: string; payableDate?: string; reference?: string | null; notes?: string | null;
  customer?: { id: string; name: string } | null; supplier?: { id?: string; name: string } | null;
  payments?: { id: string; amount: string; date: string; notes?: string | null; createdAt?: string }[];
  sale?: { saleNo: string; items: { name: string; quantity: number }[] } | null;
  /** The purchase this payable was opened for. Paid-at-purchase is what left the wallet then. */
  purchase?: { txnNo: string; date: string; total: string; paidAtPurchase: string; items: { name: string; quantity: number }[] } | null;
}

export interface StatementLine { key: string; date: string; ref: string; what: string; took: bigint; paid: bigint; balance: bigint }

const OPEN = (status: string) => status !== "PAID" && status !== "CANCELLED" && status !== "WRITTEN_OFF";

const leftOf = (remainingAmount: string | bigint) => typeof remainingAmount === "bigint" ? remainingAmount : BigInt(remainingAmount);

/** Still to collect or pay. A paid or written-off bill is not, even if a remaining amount was left on it. */
export function isOutstandingDebt(status: string, remainingAmount: string | bigint): boolean {
  if (!OPEN(status)) return false;
  return leftOf(remainingAmount) > 0n;
}

/** Paid (or written off). Cancelled bills are left out of both lists. */
export function isSettledDebt(status: string, remainingAmount: string | bigint): boolean {
  if (status === "CANCELLED") return false;
  return !isOutstandingDebt(status, remainingAmount);
}

export function outstandingDebts<T extends { status: string; remainingAmount: string | bigint }>(records: readonly T[]): T[] {
  return records.filter((r) => isOutstandingDebt(r.status, r.remainingAmount));
}

export function settledDebts<T extends { status: string; remainingAmount: string | bigint }>(records: readonly T[]): T[] {
  return records.filter((r) => isSettledDebt(r.status, r.remainingAmount));
}

/** People who still owe something. Someone paid up is not on the main list. */
export function peopleStillOwing<T extends { owed: bigint }>(people: readonly T[]): T[] {
  return people.filter((p) => p.owed > 0n);
}

export interface DebtTxn { date: string; kind: "took" | "paid"; amount: bigint; note: string }

/** The dates and amounts behind one bill: what was taken, then each payment. */
export function debtTransactions(record: Pick<DebtRecord, "id" | "originalAmount" | "remainingAmount" | "creditDate" | "payableDate" | "payments" | "purchase" | "sale" | "reference" | "notes" | "txnNo">): DebtTxn[] {
  const bill = billView(record as DebtRecord);
  const txns: DebtTxn[] = [{ date: bill.date, kind: "took", amount: bill.took, note: "Took" }];
  for (const p of bill.payments) {
    txns.push({ date: p.date, kind: "paid", amount: BigInt(p.amount), note: p.notes?.trim() || "Payment" });
  }
  txns.sort((a, b) => a.date === b.date ? (a.kind === "took" ? -1 : 1) - (b.kind === "took" ? -1 : 1) : a.date < b.date ? -1 : 1);
  return txns;
}

/** Everything one person took and paid, oldest first, with the balance after each line.
 *  Cancelled records are left out (the lists do not send them). */
export function statementLines(records: readonly DebtRecord[]): { lines: StatementLine[]; took: bigint; paid: bigint; owed: bigint } {
  const rows: Omit<StatementLine, "balance">[] = [];
  for (const r of records) {
    if (r.status === "CANCELLED") continue;
    const day = r.creditDate ?? r.payableDate ?? "";
    const what = r.sale ? r.sale.items.map((l) => `${l.name} ×${l.quantity}`).join(", ") : r.reference || (r.notes?.startsWith("Auto-created") ? "" : r.notes) || "";
    rows.push({ key: `d-${r.id}`, date: day, ref: r.sale?.saleNo ?? r.txnNo, what, took: BigInt(r.originalAmount), paid: 0n });
    for (const p of r.payments ?? []) {
      rows.push({ key: `p-${p.id}`, date: p.date, ref: r.sale?.saleNo ?? r.txnNo, what: p.notes || "Payment", took: 0n, paid: BigInt(p.amount) });
    }
  }
  // By day; on the same day what was taken comes before what was paid back.
  rows.sort((a, b) => a.date === b.date ? (a.took > 0n ? -1 : 1) - (b.took > 0n ? -1 : 1) : a.date < b.date ? -1 : 1);
  let balance = 0n;
  const lines = rows.map((r) => { balance += r.took - r.paid; return { ...r, balance }; });
  const took = rows.reduce((n, r) => n + r.took, 0n);
  const paid = rows.reduce((n, r) => n + r.paid, 0n);
  const owed = records.filter((r) => OPEN(r.status)).reduce((n, r) => n + BigInt(r.remainingAmount), 0n);
  return { lines, took, paid, owed };
}

export interface BillView {
  date: string;
  ref: string;
  what: string;
  took: bigint;
  left: bigint;
  payments: { id: string; date: string; amount: string; notes?: string | null }[];
}

/** One bill, as the statement shows it. A sale is the bill, not the credit number. A purchase
 *  is the bill, not the payable number beside it. Money paid when the purchase was made is a
 *  payment on that date, when the payable was opened only for what was still unpaid. */
export function billView(r: DebtRecord): BillView {
  const later = [...(r.payments ?? [])].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const original = BigInt(r.originalAmount);
  const at = r.purchase ? BigInt(r.purchase.paidAtPurchase) : 0n;
  const openedForTheUnpaidPart = Boolean(r.purchase && at > 0n && BigInt(r.purchase.total) === original + at);
  const payments = openedForTheUnpaidPart
    ? [{ id: `at-${r.id}`, date: r.purchase!.date, amount: r.purchase!.paidAtPurchase, notes: "Paid at purchase" }, ...later]
    : later;
  const saleWhat = r.sale ? r.sale.items.map((l) => `${l.name} ×${l.quantity}`).join(", ") : "";
  const purchaseWhat = r.purchase ? r.purchase.items.map((l) => `${l.name} ×${l.quantity}`).join(", ") : "";
  const note = r.reference || (r.notes?.startsWith("Auto-created") ? "" : r.notes) || "";
  return {
    date: r.purchase?.date ?? r.creditDate ?? r.payableDate ?? "",
    ref: r.sale?.saleNo ?? r.purchase?.txnNo ?? r.txnNo,
    what: saleWhat || purchaseWhat || (r.sale || r.purchase ? "" : note),
    took: openedForTheUnpaidPart ? BigInt(r.purchase!.total) : original,
    left: BigInt(r.remainingAmount),
    payments,
  };
}

/** The three totals: what was taken or bought, what was paid, and what is still owed.
 *  Taken and paid follow each bill as billView shows it. Still owed is the amount stored
 *  on each open bill. Nothing is rewritten. */
export function statementTotals(records: readonly DebtRecord[]): { took: bigint; paid: bigint; owed: bigint } {
  let took = 0n;
  let paid = 0n;
  for (const r of records) {
    if (r.status === "CANCELLED") continue;
    const bill = billView(r);
    took += bill.took;
    for (const p of bill.payments) paid += BigInt(p.amount);
  }
  const owed = records.filter((r) => OPEN(r.status)).reduce((n, r) => n + BigInt(r.remainingAmount), 0n);
  return { took, paid, owed };
}

/** Each person's totals over every day: one row a person, for the "By person" list. */
export function debtsByPerson(records: readonly DebtRecord[], kind: "receivable" | "payable") {
  const m = new Map<string, { id: string; name: string; count: number; took: bigint; paid: bigint; owed: bigint }>();
  for (const r of records) {
    if (r.status === "CANCELLED") continue;
    const who = kind === "receivable" ? r.customer : r.supplier;
    if (!who?.id) continue;
    const t = m.get(who.id) ?? { id: who.id, name: who.name, count: 0, took: 0n, paid: 0n, owed: 0n };
    const bill = billView(r);
    t.count += 1;
    t.took += bill.took;
    t.paid += bill.payments.reduce((n, p) => n + BigInt(p.amount), 0n);
    if (OPEN(r.status)) t.owed += BigInt(r.remainingAmount);
    m.set(who.id, t);
  }
  return [...m.values()].sort((a, b) => a.owed === b.owed ? a.name.localeCompare(b.name) : b.owed > a.owed ? 1 : -1);
}

/** The main list: each bill that is still open, and only the amount still owed. A payment
 *  already made is not in this list. */
export function stillOwedLines(records: readonly DebtRecord[]) {
  return records
    .filter((r) => r.status !== "CANCELLED" && isOutstandingDebt(r.status, r.remainingAmount))
    .map((r) => {
      const v = billView(r);
      return { id: r.id, date: v.date, ref: v.ref, what: v.what, left: v.left };
    });
}

/** Payments already made, including on a bill that is still open, plus bills paid off.
 *  These belong in Details, not beside what is still owed. */
export function paidDetail(records: readonly DebtRecord[]) {
  const bills = records.filter((r) => r.status !== "CANCELLED");
  const settled = bills.filter((r) => isSettledDebt(r.status, r.remainingAmount));
  const payments = bills.filter((r) => isOutstandingDebt(r.status, r.remainingAmount)).flatMap((r) => {
    const v = billView(r);
    return v.payments.map((p) => ({ id: p.id, date: p.date, bill: v.ref, what: v.what, amount: p.amount, notes: p.notes?.trim() || "Payment" }));
  });
  return { settled, payments };
}

function owedRow(r: DebtRecord) {
  const v = billView(r);
  return (
    <tr key={`d-${r.id}`}>
      <td className="whitespace-nowrap px-2 py-1.5 text-xs">{v.date}</td>
      <td className="px-2 py-1.5 text-xs">
        <div className="font-medium">{v.ref}</div>
        {v.what && <div className="text-gray-500 dark:text-zinc-400">{v.what}</div>}
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">{fmtMoney(v.left.toString())}</td>
    </tr>
  );
}

function billRows(r: DebtRecord) {
  const v = billView(r);
  return [
    <tr key={`d-${r.id}`} className="bg-gray-50/80 dark:bg-night-800/40">
      <td className="whitespace-nowrap px-2 py-1.5 text-xs">{v.date}</td>
      <td className="px-2 py-1.5 text-xs">
        <div className="font-medium">{v.ref}</div>
        {v.what && <div className="text-gray-500 dark:text-zinc-400">{v.what}</div>}
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums">{fmtMoney(v.took.toString())}</td>
      <td className="px-2 py-1.5" />
      <td className={cn("whitespace-nowrap px-2 py-1.5 text-right text-xs font-semibold tabular-nums", v.left > 0n ? "text-amber-700 dark:text-amber-300" : "text-gray-400 dark:text-zinc-500")}>
        {v.left > 0n ? fmtMoney(v.left.toString()) : "Paid off"}
      </td>
    </tr>,
    ...v.payments.map((p) => (
      <tr key={`p-${p.id}`}>
        <td className="whitespace-nowrap px-2 py-1 pl-4 text-xs text-gray-500 dark:text-zinc-400">{p.date}</td>
        <td className="px-2 py-1 text-xs text-green-700 dark:text-green-300">{p.notes?.trim() || "Payment"}</td>
        <td className="px-2 py-1" />
        <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums text-green-700 dark:text-green-300">{fmtMoney(p.amount)}</td>
        <td className="px-2 py-1" />
      </tr>
    )),
  ];
}

/** Tap a name: that person's whole debt in one place — every day they took or paid, and the totals.
 *  What is still owed leads. Bills already paid sit under Details. */
export function DebtStatement({ kind, person, onClose }: {
  kind: "receivable" | "payable";
  person: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const [records, setRecords] = useState<DebtRecord[] | null>(null);
  const [showPaidFor, setShowPaidFor] = useState<string | null>(null);
  const showPaid = !!person && showPaidFor === person.id;
  const { push } = useToast();
  useEffect(() => {
    if (!person) return;
    let live = true;
    const base = kind === "receivable" ? "/api/v1/receivables" : "/api/v1/payables";
    const key = kind === "receivable" ? "customerId" : "supplierId";
    api<{ items: DebtRecord[] }>(`${base}?pageSize=1000&${key}=${encodeURIComponent(person.id)}`)
      .then((d) => { if (live) setRecords(d.items); })
      .catch((e) => push(e instanceof Error ? e.message : "Failed", "error"));
    return () => { live = false; setRecords(null); };
  }, [kind, person, push]);

  const s = records ? statementTotals(records) : null;
  // The list is only what is still owed. A payment already made, and a bill already paid,
  // sit under Details so they are not mixed into that list. The three totals stay the stored amounts.
  const bills = (records ?? [])
    .filter((r) => r.status !== "CANCELLED")
    .slice()
    .sort((a, b) => (a.creditDate ?? a.payableDate ?? "").localeCompare(b.creditDate ?? b.payableDate ?? ""));
  const openBills = bills.filter((r) => isOutstandingDebt(r.status, r.remainingAmount));
  const settledBills = bills.filter((r) => isSettledDebt(r.status, r.remainingAmount));
  const paid = paidDetail(bills);
  const hasDetail = paid.payments.length > 0 || settledBills.length > 0;
  return (
    <Modal open={!!person} onClose={onClose} title={person?.name ?? ""} wide>
      {!s || !records ? <Spinner /> : (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <StatCard label={kind === "receivable" ? "Total taken" : "Total bought on credit"} value={fmtMoney(s.took.toString())} />
            <StatCard label="Total paid" value={fmtMoney(s.paid.toString())} tone="green" />
            <StatCard label="Still owed" value={fmtMoney(s.owed.toString())} tone={kind === "receivable" ? "amber" : "red"} />
          </div>
          {bills.length === 0 ? <Empty message="No credit records" /> : (
            <>
              {openBills.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 dark:border-amber-900 dark:bg-amber-950/30">
                  <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">Still open</p>
                  <ul className="mt-1 space-y-1">
                    {openBills.map((r) => {
                      const v = billView(r);
                      return (
                        <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate">
                            <span className="font-medium">{v.ref}</span>
                            {v.what && <span className="text-gray-600 dark:text-zinc-300">{` · ${v.what}`}</span>}
                          </span>
                          <b className="shrink-0 tabular-nums text-amber-800 dark:text-amber-200">{fmtMoney(r.remainingAmount)}</b>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {openBills.length === 0 && <Empty message="Nothing still owed" />}
              {openBills.length > 0 && (
                <Table headers={["Date", "Bill", "Still owed"]} rightAlign={[2]} dense>
                  {openBills.map((r) => owedRow(r))}
                  <tr className="border-t-2 border-gray-300 font-semibold dark:border-zinc-600">
                    <td className="px-2 py-2" colSpan={2}>Total</td>
                    <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(s.owed.toString())}</td>
                  </tr>
                </Table>
              )}
              {hasDetail && (
                <button type="button" onClick={() => { if (person) setShowPaidFor(showPaid ? null : person.id); }} className="text-sm font-medium text-brand-600 dark:text-brand-400 hover:underline">
                  {showPaid ? "Hide details" : "Details"}
                </button>
              )}
              {showPaid && hasDetail && (
                <Table headers={["Date", "Bill", "Took", "Paid", "Left"]} rightAlign={[2, 3, 4]} dense>
                  {paid.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap px-2 py-1.5 text-xs text-gray-500 dark:text-zinc-400">{p.date}</td>
                      <td className="px-2 py-1.5 text-xs">
                        <span className="font-medium">{p.bill}</span>
                        {p.what && <span className="text-gray-500 dark:text-zinc-400">{` · ${p.what}`}</span>}
                        <div className="text-green-700 dark:text-green-300">{p.notes}</div>
                      </td>
                      <td className="px-2 py-1.5" />
                      <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums text-green-700 dark:text-green-300">{fmtMoney(p.amount)}</td>
                      <td className="px-2 py-1.5" />
                    </tr>
                  ))}
                  {settledBills.flatMap((r) => billRows(r))}
                </Table>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
