"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { api } from "@/lib/client";
import { isValidPhone, PHONE_ERROR } from "@/lib/phone";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, StatCard, useToast } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { ContactCsvTools, type ContactBalanceRow } from "@/components/ContactCsv";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { PageHeader } from "@/components/PageHeader";


/** The value has to be written out.
 *
 *  An <option> with no value attribute submits its own text, and this app translates the
 *  text in the page — so in Myanmar the select posted "ကုန်သွင်းသူ" where the API expects
 *  "SUPPLIER", and saving a supplier failed with a validation error nobody could act on.
 */
const CONTACT_TYPES = [
  { value: "CUSTOMER", label: "Customer" },
  { value: "SUPPLIER", label: "Supplier" },
  { value: "AGENT", label: "Agent" },
  { value: "CREDITOR", label: "Creditor" },
  { value: "DEBTOR", label: "Debtor" },
  { value: "OTHER", label: "Other" },
];

export default function CustomersPage() {
  const cur = useCurrency();
  const [contacts, setContacts] = useState<ContactBalanceRow[] | null>(null);
  const [q, setQ] = useState("");
  // Customers only to start with; suppliers have their own list (Purchases → Suppliers), so
  // the two are not mixed. Another type, or all of them, is one pick away.
  const [type, setType] = useState("CUSTOMER");
  const [showNew, setShowNew] = useNewModal();
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const { push } = useToast();
  const { hasPerm } = useAuth();

  const [form, setForm] = useState({ name: "", phone: "", telegram: "", address: "", type: "CUSTOMER", supplierType: "", notes: "" });

  // Every contact of the type with what they owe and are owed; the search filters here.
  // Only the newest load may set the list, so a slow earlier answer cannot overwrite
  // the list a create just refreshed.
  const loadSeq = useRef(0);
  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    api<ContactBalanceRow[]>(`/api/v1/customers/balances${type ? `?type=${type}` : ""}`)
      .then((rows) => { if (seq === loadSeq.current) setContacts(rows); })
      .catch((e) => { if (seq === loadSeq.current) push(e.message, "error"); });
  }, [type, push]);
  useEffect(load, [load]);
  const needle = q.trim().toLowerCase();
  const shown = (contacts ?? []).filter((c) => !needle || c.name.toLowerCase().includes(needle) || (c.phone ?? "").includes(needle));
  const showRec = shown.some((c) => c.theyOwe !== null);
  const showPay = shown.some((c) => c.weOwe !== null);
  const sumOf = (k: "theyOwe" | "weOwe") => shown.reduce((n, c) => n + BigInt(c[k] ?? "0"), 0n);

  async function create() {
    setBusy(true);
    try {
      await api("/api/v1/customers", { method: "POST", body: { ...form, supplierType: form.supplierType || null } });
      push("Contact created");
      setShowNew(false);
      setForm({ name: "", phone: "", telegram: "", address: "", type: "CUSTOMER", supplierType: "", notes: "" });
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-2">
      <PageHeader
        title={<>Customers & Contacts</>}
        lead={
          <>
            <input placeholder="Search name or phone…" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 min-w-0 w-full flex-1 rounded-lg border border-gray-300 bg-white px-3 text-base outline-none focus:border-brand-500 dark:border-night-700 dark:bg-night-800 sm:max-w-xs sm:text-sm" />
            <select value={type} onChange={(e) => setType(e.target.value)} className="h-9 min-w-0 shrink-0 rounded-lg border border-gray-300 bg-white px-2 text-sm dark:border-night-700 dark:bg-night-800">
              <option value="">All types</option>
              {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </>
        }
      >
        <ContactCsvTools type={type === "CUSTOMER" || type === "SUPPLIER" ? type : ""} label={type === "SUPPLIER" ? "Suppliers" : type === "CUSTOMER" ? "Customers" : "Contacts"} onDone={load} />
        {hasPerm("customer.manage") && (
          <Button onClick={() => setShowNew(true)}><Plus size={16} className="mr-1 inline" />New contact</Button>
        )}
      </PageHeader>

      {(showRec || showPay) && (
        <div className={`grid gap-2 ${showRec && showPay ? "grid-cols-2" : ""}`}>
          {showRec && <StatCard label="Customers owe us" value={fmtMoney(sumOf("theyOwe").toString(), cur)} tone="amber" />}
          {showPay && <StatCard label="We owe suppliers" value={fmtMoney(sumOf("weOwe").toString(), cur)} tone="red" />}
        </div>
      )}

      {!contacts ? <Spinner /> : shown.length === 0 ? (
        <Card><Empty message={q.trim() ? "No contact matches that search" : "No contacts yet"} actionLabel={!q.trim() && hasPerm("customer.manage") ? "New contact" : undefined} onAction={() => setShowNew(true)} /></Card>
      ) : (
        <Table headers={["Name", "Phone", "Type", "Sold / bought", ...(showRec ? ["They owe us"] : []), ...(showPay ? ["We owe them"] : []), "Notes"]}
          hideOnMobile={[2, 4 + (showRec ? 1 : 0) + (showPay ? 1 : 0)]}
          rightAlign={[3, 4, ...(showRec && showPay ? [5] : [])]}>
          {shown.map((c) => (
            <tr key={c.id} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-night-800/50" onClick={() => router.push(`/customers/${c.id}`)}>
              <td className="max-w-[7.5rem] truncate px-2 py-1.5 font-medium text-brand-600 dark:text-brand-300 sm:max-w-none sm:px-3">{c.name}</td>
              <td className="whitespace-nowrap px-2 py-1.5 tabular-nums sm:px-3">{c.phone ?? "—"}</td>
              <td className="hidden whitespace-nowrap px-3 py-1.5 text-xs sm:table-cell">{c.type}{c.type === "SUPPLIER" && <span className="ml-1.5 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-night-800 dark:text-zinc-300">{c.supplierType === "SERVICE" ? "ဝန်ဆောင်မှု" : c.supplierType === "SALE" ? "ရောင်းရန် ပစ္စည်း" : "အမျိုးအစား မသတ်မှတ်"}</span>}</td>
              <td className="px-3 py-1.5 text-right text-xs tabular-nums">
                {BigInt(c.sold) > 0n && <div>{fmtMoney(c.sold)}</div>}
                {BigInt(c.bought) > 0n && <div className="text-gray-500 dark:text-zinc-400">{fmtMoney(c.bought)}</div>}
              </td>
              {showRec && <td className="px-3 py-1.5 text-right tabular-nums">{c.theyOwe && BigInt(c.theyOwe) > 0n ? <b className="text-amber-700 dark:text-amber-400">{fmtMoney(c.theyOwe)}</b> : "—"}</td>}
              {showPay && <td className="px-3 py-1.5 text-right tabular-nums">{c.weOwe && BigInt(c.weOwe) > 0n ? <b className="text-red-600 dark:text-red-400">{fmtMoney(c.weOwe)}</b> : "—"}</td>}
              <td className="hidden px-3 py-1.5 text-xs text-gray-500 dark:text-zinc-400 sm:table-cell">{c.notes ?? ""}</td>
            </tr>
          ))}
        </Table>
      )}

      <Modal open={showNew} onClose={() => setShowNew(false)} title="New contact" footer={<>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button onClick={create} disabled={busy || !form.name || !isValidPhone(form.phone)}>Create</Button>
        </>}>
        <div className="space-y-2">
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Phone" inputMode="tel" error={isValidPhone(form.phone) ? undefined : PHONE_ERROR} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Select label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </div>
          {form.type === "SUPPLIER" && (
            <Select label="အဝယ် အမျိုးအစား" value={form.supplierType} onChange={(e) => setForm({ ...form, supplierType: e.target.value })}>
              <option value="">မသတ်မှတ်ရသေး (အဝယ်မှာ မေးမည်)</option>
          <option value="SALE">ရောင်းရန် ပစ္စည်း (Sale Supplier)</option>
              <option value="SERVICE">ဝန်ဆောင်မှု (Service Supplier)</option>
            </Select>
          )}
          <Input label="Telegram" value={form.telegram} onChange={(e) => setForm({ ...form, telegram: e.target.value })} />
          <Input label="Shop address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
