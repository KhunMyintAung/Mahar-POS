"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { Modal, Spinner, Table, Empty, StatCard, useToast } from "@/components/ui";

/** One debt record as the receivables/payables lists send it. */
export interface DebtRecord {
  id: string; txnNo: string; originalAmount: string; paidAmount: string; remainingAmount: string;
  status: string; creditDate?: string; payableDate?: string; reference?: string | null; notes?: string | null;
  customer?: { id: string; name: string } | null; supplier?: { id?: string; name: string } | null;
  payments?: { id: string; amount: string; date: string; notes?: string | null; createdAt?: string }[];
  sale?: { saleNo: string; items: { name: string; quantity: number }[] } | null;
}

export interface StatementLine { key: string; date: string; ref: string; what: string; took: bigint; paid: bigint; balance: bigint }

const OPEN = (status: string) => status !== "PAID" && status !== "CANCELLED" && status !== "WRITTEN_OFF";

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

/** Each person's totals over every day: one row a person, for the "By person" list. */
export function debtsByPerson(records: readonly DebtRecord[], kind: "receivable" | "payable") {
  const m = new Map<string, { id: string; name: string; count: number; took: bigint; paid: bigint; owed: bigint }>();
  for (const r of records) {
    if (r.status === "CANCELLED") continue;
    const who = kind === "receivable" ? r.customer : r.supplier;
    if (!who?.id) continue;
    const t = m.get(who.id) ?? { id: who.id, name: who.name, count: 0, took: 0n, paid: 0n, owed: 0n };
    t.count += 1;
    t.took += BigInt(r.originalAmount);
    t.paid += BigInt(r.paidAmount);
    if (OPEN(r.status)) t.owed += BigInt(r.remainingAmount);
    m.set(who.id, t);
  }
  return [...m.values()].sort((a, b) => a.owed === b.owed ? a.name.localeCompare(b.name) : b.owed > a.owed ? 1 : -1);
}

/** Tap a name: that person's whole debt in one place — every day they took or paid, and the totals. */
export function DebtStatement({ kind, person, onClose }: {
  kind: "receivable" | "payable";
  person: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const [records, setRecords] = useState<DebtRecord[] | null>(null);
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

  const s = records ? statementLines(records) : null;
  return (
    <Modal open={!!person} onClose={onClose} title={person?.name ?? ""} wide>
      {!s ? <Spinner /> : (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <StatCard label={kind === "receivable" ? "Total taken" : "Total bought on credit"} value={fmtMoney(s.took.toString())} />
            <StatCard label="Total paid" value={fmtMoney(s.paid.toString())} tone="green" />
            <StatCard label="Still owed" value={fmtMoney(s.owed.toString())} tone={kind === "receivable" ? "amber" : "red"} />
          </div>
          {s.lines.length === 0 ? <Empty message="No credit records" /> : (
            <Table headers={["Date", "Details", "Took", "Paid", "Balance"]} rightAlign={[2, 3, 4]}>
              {s.lines.map((l) => (
                <tr key={l.key}>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{l.date}<br /><span className="text-gray-500">{l.ref}</span></td>
                  <td className="px-3 py-2 text-xs">{l.what || "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.took > 0n ? fmtMoney(l.took.toString()) : ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-green-600">{l.paid > 0n ? fmtMoney(l.paid.toString()) : ""}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{fmtMoney(l.balance.toString())}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-gray-300 font-semibold dark:border-gray-600">
                <td className="px-3 py-2" colSpan={2}>Total</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(s.took.toString())}</td>
                <td className="px-3 py-2 text-right tabular-nums text-green-600">{fmtMoney(s.paid.toString())}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(s.owed.toString())}</td>
              </tr>
            </Table>
          )}
        </div>
      )}
    </Modal>
  );
}
