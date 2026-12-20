"use client";

import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { Button, Card, Empty, Input, Modal, Select, Table, useToast } from "@/components/ui";

export interface Supplier { id: string; name: string; phone?: string | null; address?: string | null; notes?: string | null; supplierType?: string | null }
/** What the shop has bought from one supplier: purchases, their total, what is still owed, and
 *  expense entries paid to them (Income & Expense). */
export interface SupplierTotals { count: number; total: bigint; unpaid: bigint; expense: bigint }

const emptyForm = { name: "", phone: "", telegram: "", address: "", notes: "", supplierType: "" };

/** Add a supplier; calls back with the new one so the caller can pick it straight away. */
export function NewSupplierModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (s: Supplier) => void }) {
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();

  function close() {
    setForm(emptyForm);
    onClose();
  }

  async function create() {
    setBusy(true);
    try {
      const created = await api<Supplier>("/api/v1/customers", {
        method: "POST",
        body: { ...form, supplierType: form.supplierType || null, type: "SUPPLIER", creditLimit: "0" },
      });
      push("Supplier created");
      setForm(emptyForm);
      onCreated(created);
    } catch (error) {
      push(error instanceof Error ? error.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title="New supplier">
      <div className="space-y-3">
        <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Telegram" value={form.telegram} onChange={(e) => setForm({ ...form, telegram: e.target.value })} />
        </div>
        <Select label="အဝယ် အမျိုးအစား" value={form.supplierType} onChange={(e) => setForm({ ...form, supplierType: e.target.value })}>
          <option value="">မသတ်မှတ်ရသေး (အဝယ်မှာ မေးမည်)</option>
          <option value="SALE">ရောင်းရန် ပစ္စည်း (Sale Supplier)</option>
          <option value="SERVICE">ဝန်ဆောင်မှု (Service Supplier)</option>
        </Select>
        <Input label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button onClick={create} disabled={busy || !form.name.trim()}>{busy ? "Saving..." : "Create supplier"}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** The Suppliers tab of Purchases: each supplier with what was bought from them, a way to see
 *  those purchases, and a new purchase from them in one tap. */
export function SupplierList({ suppliers, totals, onShowPurchases, onNewPurchase, onAdd }: {
  suppliers: Supplier[];
  totals: Map<string, SupplierTotals>;
  onShowPurchases: (s: Supplier) => void;
  /** Left out when the user cannot record purchases. */
  onNewPurchase?: (s: Supplier) => void;
  /** Shown in the empty list, when the user may add a supplier. */
  onAdd?: () => void;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const sum = (s: Supplier) => { const t = totals.get(s.id); return t ? t.total + t.expense : 0n; };
  // The ones dealt with in the period shown come first, biggest first.
  const shown = suppliers
    .filter((s) => !needle || s.name.toLowerCase().includes(needle) || (s.phone ?? "").includes(needle))
    .sort((a, b) => { const x = sum(a), y = sum(b); return x === y ? a.name.localeCompare(b.name) : y > x ? 1 : -1; });

  return (
    <div className="space-y-3">
      <input
        placeholder="Search supplier name or phone..."
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="min-h-9 w-full rounded-lg border border-gray-300 bg-white px-3 text-base outline-none focus:border-brand-500 dark:border-night-700 dark:bg-night-800 sm:max-w-xs sm:text-sm"
      />
      {shown.length === 0 ? (
        <Card><Empty message={needle ? "No supplier matches that search" : "No suppliers yet"} actionLabel={!needle && onAdd ? "New supplier" : undefined} onAction={onAdd} /></Card>
      ) : (
        <Table headers={["Name", "Phone", "Purchases", "Bought", "Expense", "Total", "Unpaid", ""]} rightAlign={[2, 3, 4, 5, 6]}>
          {shown.map((s) => {
            const t = totals.get(s.id);
            const all = sum(s);
            return (
              <tr key={s.id} className={all === 0n ? "text-gray-400 dark:text-zinc-500" : ""}>
                <td className="px-3 py-2.5">
                  <Link href={`/customers/${s.id}`} className="font-medium text-brand-600 dark:text-brand-400 hover:underline">{s.name}</Link>
                  <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-night-800 dark:text-zinc-300">{s.supplierType === "SERVICE" ? "ဝန်ဆောင်မှု" : s.supplierType === "SALE" ? "ရောင်းရန် ပစ္စည်း" : "အမျိုးအစား မသတ်မှတ်"}</span>
                  {s.address && <div className="max-w-[16rem] truncate text-xs text-gray-500 dark:text-zinc-400">{s.address}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-sm">{s.phone || "-"}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{t?.count ?? 0}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{fmtMoney((t?.total ?? 0n).toString())}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{fmtMoney((t?.expense ?? 0n).toString())}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{fmtMoney(all.toString())}</td>
                <td className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${t && t.unpaid > 0n ? "font-semibold text-amber-600 dark:text-amber-400" : "text-gray-400 dark:text-zinc-500"}`}>
                  {fmtMoney((t?.unpaid ?? 0n).toString())}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  {(t?.count ?? 0) > 0 && <Button size="sm" variant="ghost" onClick={() => onShowPurchases(s)}>Purchases</Button>}
                  {onNewPurchase && <Button size="sm" variant="secondary" onClick={() => onNewPurchase(s)}>New purchase</Button>}
                </td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}
