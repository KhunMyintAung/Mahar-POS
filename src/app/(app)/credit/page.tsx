"use client";

import { useCallback, useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, Plus, Printer } from "lucide-react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { PageHeader } from "@/components/PageHeader";
import { DayPicker, todayDate } from "@/components/DayPicker";
import { receiptForSale, SaleReprintDialog, type SavedSale } from "@/components/SaleReprint";
import type { ReceiptData } from "@/components/SaleReceipt";
import { DebtStatement, debtTransactions, debtsByPerson, outstandingDebts, paidDetail, peopleStillOwing, settledDebts, stillOwedLines, type DebtRecord } from "@/components/DebtStatement";

interface Item {
  id: string; txnNo: string; originalAmount: string; paidAmount: string; remainingAmount: string;
  currency: string; dueDate?: string; status: string; aging: string; notes?: string;
  customer?: { id: string; name: string; phone?: string; address?: string }; supplier?: { id?: string; name: string; phone?: string };
  creditDate?: string; payableDate?: string; category?: string; reference?: string;
  /** The POS sale the debt came from, with what was bought. */
  sale?: { saleNo: string; date: string; items: { name: string; quantity: number; lineTotal: string }[] } | null;
  payments?: { id: string; amount: string; date: string; notes?: string | null }[];
}

/** What a debt is for. A POS sale's number opens its items on a tap, beside a Reprint of
 *  its slip; any other debt shows its reference or note. */
function DebtFor({ it, onReprint }: { it: Item; onReprint?: (saleNo: string) => void }) {
  const [open, setOpen] = useState(false);
  const note = it.sale ? "" : it.reference || (it.notes?.startsWith("Auto-created") ? "" : it.notes) || "";
  return (
    <div className="mt-0.5 space-y-1 text-xs text-gray-500 dark:text-zinc-400">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{it.creditDate ?? it.payableDate}</span>
        {it.customer?.address && <span>{it.customer.address}</span>}
      </div>
      {it.sale && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => setOpen(!open)} className="inline-flex min-h-9 items-center gap-0.5 whitespace-nowrap rounded-md border border-brand-200 bg-brand-50 px-2 font-medium tabular-nums text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300">
            {it.sale.saleNo} <ChevronDown size={12} className={cn("transition", open && "rotate-180")} />
          </button>
          {onReprint && (
            <button type="button" onClick={() => onReprint(it.sale!.saleNo)} className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md border border-gray-300 px-2 font-medium text-gray-700 dark:border-night-700 dark:text-zinc-200">
              <Printer size={12} />Reprint
            </button>
          )}
        </div>
      )}
      {open && it.sale && (
        <ul className="space-y-0.5 rounded-md bg-gray-50 px-2 py-1.5 text-gray-700 dark:bg-night-800/60 dark:text-zinc-300">
          {it.sale.items.map((l, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span className="min-w-0"><span>{l.name}</span> <span className="tabular-nums">×{l.quantity}</span></span>
              <span className="shrink-0 tabular-nums">{fmtMoney(l.lineTotal)}</span>
            </li>
          ))}
        </ul>
      )}
      {note && <div className="text-gray-700 dark:text-zinc-300">{note}</div>}
    </div>
  );
}
interface Contact { id: string; name: string; type: string }
interface Wallet { id: string; name: string; currency: string; currentBalance: string }

function CreditContent() {
  const cur = useCurrency();
  const search = useSearchParams();
  const [tab, setTab] = useState<"receivable" | "payable">(search.get("tab") === "payable" ? "payable" : "receivable");
  const [items, setItems] = useState<Item[] | null>(null);
  const [outstanding, setOutstanding] = useState("0");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [showNew, setShowNew] = useNewModal();
  const [payItem, setPayItem] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  // Records of the day shown (today to start with), or of every day. Total outstanding is
  // always everything still owed.
  const [day, setDay] = useState(todayDate);
  const [allDates, setAllDates] = useState(false);
  const { push } = useToast();
  const { hasPerm, defaultBranchId, me } = useAuth();
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  // "By person": each person's totals over every day. A name opens their statement.
  const [view, setView] = useState<"records" | "people">("records");
  const [everyRecord, setEveryRecord] = useState<DebtRecord[] | null>(null);
  const [statementFor, setStatementFor] = useState<{ id: string; name: string } | null>(null);
  const [showPaid, setShowPaid] = useState(false);

  /** The slip of the sale a debt came from, rebuilt from the saved sale. */
  async function reprint(saleNo: string) {
    try {
      const d = await api<{ sales: SavedSale[] }>(`/api/v1/sales?q=${encodeURIComponent(saleNo)}&pageSize=5`);
      const sale = d.sales.find((s) => s.txnNo === saleNo);
      if (!sale) return push(`${saleNo} not found`, "error");
      setReceipt(receiptForSale(sale, me?.business));
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    }
  }

  // loan: money handed out (to a friend, a walk-in customer) — it leaves a wallet now.
  // contactId "new": someone not saved yet, by name and phone.
  const [form, setForm] = useState({ contactId: "", amount: "", dueDate: "", reference: "", notes: "", category: "", walletId: "", loan: false, personName: "", personPhone: "" });
  const [pay, setPay] = useState({ amount: "", walletId: "", notes: "" });

  const isRec = tab === "receivable";
  const base = isRec ? "/api/v1/receivables" : "/api/v1/payables";

  const load = useCallback(() => {
    setItems(null);
    api<{ items: Item[]; totalOutstanding: string }>(`${base}?pageSize=${allDates ? 100 : 1000}${allDates ? "" : `&date=${day}`}`)
      .then((d) => { setItems(d.items); setOutstanding(d.totalOutstanding); })
      .catch((e) => push(e.message, "error"));
    setEveryRecord(null);
    if (view === "people") {
      api<{ items: DebtRecord[] }>(`${base}?pageSize=1000`).then((d) => setEveryRecord(d.items)).catch((e) => push(e.message, "error"));
    }
    api<{ contacts: Contact[] }>("/api/v1/customers?pageSize=200").then((d) => setContacts(d.contacts)).catch(() => {});
    api<Wallet[]>("/api/v1/wallets").then(setWallets).catch(() => {});
  }, [base, push, day, allDates, view]);
  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function create() {
    setBusy(true);
    try {
      await api(base, {
        method: "POST",
        body: {
          branchId: defaultBranchId,
          ...(isRec && form.contactId === "new"
            ? { person: { name: form.personName, phone: form.personPhone || undefined } }
            : { [isRec ? "customerId" : "supplierId"]: form.contactId }),
          amount: form.amount,
          dueDate: form.dueDate || undefined,
          reference: form.reference || undefined,
          notes: form.notes || undefined,
          ...(isRec ? { walletId: form.loan ? form.walletId : undefined } : { category: form.category || undefined }),
        },
      });
      push(isRec ? (form.loan ? "Loan recorded" : "Customer debt recorded") : "Payable recorded");
      setShowNew(false);
      setForm({ contactId: "", amount: "", dueDate: "", reference: "", notes: "", category: "", walletId: "", loan: false, personName: "", personPhone: "" });
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function collect() {
    if (!payItem) return;
    setBusy(true);
    try {
      await api(`${base}/${payItem.id}/payments`, { method: "POST", body: pay });
      push(isRec ? "Customer payment recorded" : "Payment recorded");
      setPayItem(null);
      setPay({ amount: "", walletId: "", notes: "" });
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const canCreate = hasPerm(isRec ? "credit.create" : "payable.create");
  const canPay = hasPerm(isRec ? "credit.collect" : "payable.pay");
  // Customers' debts list customers only, suppliers' only suppliers — never the two mixed.
  const contactOptions = contacts.filter((c) => (isRec
    ? c.type !== "SUPPLIER" && c.type !== "CREDITOR"
    : c.type === "SUPPLIER" || c.type === "CREDITOR" || c.type === "OTHER"));
  const personOf = (it: DebtRecord) => {
    const who = isRec ? it.customer : it.supplier;
    return who?.id ? { id: who.id, name: who.name } : null;
  };
  const nameCell = (it: DebtRecord, className: string) => {
    const who = personOf(it);
    const name = (isRec ? it.customer : it.supplier)?.name;
    return who
      ? <button type="button" onClick={() => setStatementFor(who)} className={cn("inline-flex min-h-9 items-center text-left leading-snug text-brand-600 dark:text-brand-300 hover:underline", className)}>{name}</button>
      : <span className={className}>{name}</span>;
  };
  const people = everyRecord ? peopleStillOwing(debtsByPerson(everyRecord, isRec ? "receivable" : "payable")) : null;
  const openItems = items ? outstandingDebts(items) : null;
  const settledSource: DebtRecord[] = view === "people" ? (everyRecord ?? []) : (items ?? []);
  const settledItems = settledDebts(settledSource);
  const paidOnOpen = (openItems ?? []).flatMap((it) => paidDetail([it]).payments.map((p) => ({ ...p, who: (isRec ? it.customer : it.supplier)?.name ?? "" })));

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      <PageHeader
        title={<>Credit & Payable</>}
        lead={
          <>
            <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-gray-100 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:bg-night-800">
              {(["receivable", "payable"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cn("flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-md px-2.5 text-xs font-medium leading-snug sm:px-3 sm:text-sm", tab === t ? "bg-white text-gray-900 shadow-sm dark:bg-night-750 dark:text-zinc-50" : "text-gray-500 dark:text-zinc-400")}
                >
                  {t === "receivable" ? "Customers owe us" : "We owe suppliers"}
                </button>
              ))}
            </div>
            <span className="whitespace-nowrap text-sm text-gray-600 dark:text-zinc-300">
              <span>Total outstanding:</span> <b className="tabular-nums text-gray-900 dark:text-zinc-100">{fmtMoney(outstanding)} MMK</b>
            </span>
          </>
        }
      >
        {canCreate && <Button onClick={() => setShowNew(true)}><Plus size={16} className="mr-1 inline" />{isRec ? "Record debt" : "New payable"}</Button>}
        {(settledItems.length > 0 || paidOnOpen.length > 0) && (
          <Button variant="secondary" onClick={() => setShowPaid(true)}>Details</Button>
        )}
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-gray-100 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:bg-night-800">
          {([["records", "Records"], ["people", "By person"]] as const).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} className={cn("flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-md px-2.5 text-xs font-medium leading-snug sm:px-3 sm:text-sm", view === v ? "bg-white text-gray-900 shadow-sm dark:bg-night-750 dark:text-zinc-50" : "text-gray-500 dark:text-zinc-400")}>{label}</button>
          ))}
        </div>
        {view === "records" && <DayPicker day={day} allDates={allDates} onDay={setDay} onAllDates={setAllDates} />}
      </div>

      {view === "people" ? (!people ? <Spinner /> : people.length === 0 ? (
        <Card><Empty message={settledItems.length > 0 ? "Nothing still owed" : `No ${tab} records`} actionLabel={canCreate ? (isRec ? "Record debt" : "New payable") : undefined} onAction={() => setShowNew(true)} /></Card>
      ) : (
        <Table headers={[isRec ? "Customer" : "Supplier", "Still owed", "Records", "Took", "Paid"]} rightAlign={[1, 2, 3, 4]}>
          {people.map((p) => (
            <tr key={p.id} className="cursor-pointer hover:bg-gray-50 dark:hover:bg-night-800/50" onClick={() => setStatementFor({ id: p.id, name: p.name })}>
              <td className="px-3 py-1.5 font-medium text-brand-600 dark:text-brand-300">{p.name}</td>
              <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{fmtMoney(p.owed.toString())}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{p.count}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(p.took.toString())}</td>
              <td className="px-3 py-1.5 text-right tabular-nums text-green-600 dark:text-green-400">{fmtMoney(p.paid.toString())}</td>
            </tr>
          ))}
        </Table>
      )) : !openItems ? <Spinner /> : openItems.length === 0 ? (
        <Card><Empty message={settledItems.length > 0 ? "Nothing still owed" : allDates ? `No ${tab} records` : "Nothing recorded on this day"} actionLabel={canCreate ? (isRec ? "Record debt" : "New payable") : undefined} onAction={() => setShowNew(true)} /></Card>
      ) : (
        <>
            <Table headers={["Txn", isRec ? "Customer" : "Supplier", "Still owed", "Transactions", "Due date", "Aging", ""]} rightAlign={[2]}>
              {openItems.map((it) => (
                <tr key={it.id}>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums">{it.txnNo}</td>
                  <td className="px-3 py-1.5">
                    <div className="font-medium">
                      {nameCell(it, "")}
                    </div>
                    <DebtFor it={it} onReprint={isRec && hasPerm("sale.view") ? reprint : undefined} />
                  </td>
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-amber-700 dark:text-amber-300">{fmtMoney(it.remainingAmount)}</td>
                  <td className="px-3 py-1.5 text-xs">
                    <ul className="space-y-0.5">
                      {stillOwedLines([it]).map((l) => (
                        <li key={l.id} className="flex justify-between gap-3">
                          <span className="shrink-0 tabular-nums text-gray-500 dark:text-zinc-400">{l.date}</span>
                          <span>{l.ref}</span>
                          <span className="tabular-nums">{fmtMoney(l.left.toString())}</span>
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums">{it.dueDate ?? "-"}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs tabular-nums">{it.aging === "CURRENT" ? "Current" : `${it.aging} days`}</td>
                  <td className="px-3 py-1.5">
                    {canPay && (
                      <Button size="sm" variant="secondary" onClick={() => { setPay({ amount: "", walletId: "", notes: "" }); setPayItem(it); }}>
                        {isRec ? "Record payment" : "Pay"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
        </>
      )}

      {/* New */}
      <Modal open={showNew} onClose={() => setShowNew(false)} title={isRec ? (form.loan ? "Record a cash loan" : "Record customer debt") : "New business payable"} footer={<>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button onClick={create} disabled={busy || !form.contactId || !form.amount || (form.contactId === "new" && !form.personName.trim()) || (isRec && form.loan && !form.walletId)}>Save</Button>
        </>}>
        <div className="space-y-2">
          {isRec && (
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 text-sm dark:bg-night-800">
              {([[true, "Cash loan"], [false, "Owes for goods"]] as const).map(([loan, label]) => (
                <button key={label} type="button" onClick={() => setForm({ ...form, loan })} className={cn("flex min-h-9 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs font-medium leading-snug sm:text-sm", form.loan === loan ? "bg-white text-gray-900 shadow-sm dark:bg-night-750 dark:text-zinc-50" : "text-gray-500 dark:text-zinc-400")}>{label}</button>
              ))}
            </div>
          )}
          <Select label={isRec ? (form.loan ? "Who borrowed it" : "Customer") : "Supplier / creditor"} value={form.contactId} onChange={(e) => setForm({ ...form, contactId: e.target.value })}>
            <option value="">Select…</option>
            {isRec && <option value="new">+ New person (friend / walk-in)</option>}
            {contactOptions.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
          </Select>
          {isRec && form.contactId === "new" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Input label="Name" autoFocus value={form.personName} onChange={(e) => setForm({ ...form, personName: e.target.value })} />
              <Input label="Phone" value={form.personPhone} inputMode="tel" onChange={(e) => setForm({ ...form, personPhone: e.target.value })} />
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label={isRec ? (form.loan ? "Amount lent (MMK)" : "Amount customer owes (MMK)") : "Amount (MMK)"} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} inputMode="decimal" />
            <Input label="Due date" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          </div>
          {!isRec && <Input label="Expense category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Rent" />}
          {isRec && form.loan && (
            <>
              <Select label="Paid out from wallet" value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
                <option value="">Select…</option>
                {wallets.filter((w) => w.currency === cur).map((w) => (
                  <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)} {w.currency})</option>
                ))}
              </Select>
              <p className="text-xs text-amber-600 dark:text-amber-400">
                The money leaves this wallet now. When it is paid back, Collect puts it back in.
              </p>
            </>
          )}
          <Input label="Reference" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>

      {/* Collect / Pay */}
      <Modal open={!!payItem} onClose={() => setPayItem(null)} title={isRec ? "Record customer payment" : `Pay ${payItem?.txnNo}`} footer={<>
          <Button variant="secondary" onClick={() => setPayItem(null)}>Cancel</Button>
          <Button onClick={collect} disabled={busy || !pay.amount || !pay.walletId}>
            {busy ? "Saving…" : isRec ? "Save payment" : "Confirm payment"}
          </Button>
        </>}>
        <div className="space-y-2">
          <p className="text-sm">
            Remaining: <b className="tabular-nums">{payItem && fmtMoney(payItem.remainingAmount)} {payItem?.currency}</b>
          </p>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input label="Amount" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} inputMode="decimal" />
            </div>
            <Button variant="secondary" className="min-h-11 shrink-0 sm:min-h-10" onClick={() => payItem && setPay({ ...pay, amount: (Number(BigInt(payItem.remainingAmount)) / 100).toString() })}>
              Full
            </Button>
          </div>
          <Select label={isRec ? "Customer paid into" : "Pay from wallet"} value={pay.walletId} onChange={(e) => setPay({ ...pay, walletId: e.target.value })}>
            <option value="">Select…</option>
            {wallets.filter((w) => w.currency === (payItem?.currency ?? cur)).map((w) => (
              <option key={w.id} value={w.id}>{isRec ? w.name : `${w.name} (${fmtMoney(w.currentBalance)})`}</option>
            ))}
          </Select>
          {isRec && <p className="text-xs text-gray-500 dark:text-zinc-400">The customer&apos;s payment will be added to this wallet. The wallet does not need an existing balance.</p>}
          <Input label="Notes" value={pay.notes} onChange={(e) => setPay({ ...pay, notes: e.target.value })} />
        </div>
      </Modal>
      <Modal open={showPaid} onClose={() => setShowPaid(false)} title="Details" wide>
        {settledItems.length === 0 && paidOnOpen.length === 0 ? <Empty message="No credit records" /> : (
          <Table headers={["Date", isRec ? "Customer" : "Supplier", "Bill", "Transactions"]} rightAlign={[]}>
            {paidOnOpen.map((p) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap px-3 py-1.5 text-xs">{p.date}</td>
                <td className="px-3 py-1.5 text-sm">{p.who}</td>
                <td className="px-3 py-1.5 text-xs">{p.bill}</td>
                <td className="px-3 py-1.5 text-xs text-green-700 dark:text-green-300">{p.notes} <span className="tabular-nums">{fmtMoney(p.amount)}</span></td>
              </tr>
            ))}
            {settledItems.map((it) => (
              <tr key={it.id}>
                <td className="whitespace-nowrap px-3 py-1.5 text-xs">{it.creditDate ?? it.payableDate}</td>
                <td className="px-3 py-1.5 text-sm">{nameCell(it, "")}</td>
                <td className="px-3 py-1.5 text-xs">{it.sale?.saleNo ?? it.txnNo}</td>
                <td className="px-3 py-1.5 text-xs">
                  <ul className="space-y-0.5">
                    {debtTransactions(it).map((t, i) => (
                      <li key={`${t.kind}-${t.date}-${i}`} className="flex justify-between gap-3">
                        <span className="text-gray-500 dark:text-zinc-400">{t.date}</span>
                        <span className={t.kind === "paid" ? "text-green-700 dark:text-green-300" : ""}>{t.note}</span>
                        <span className="tabular-nums">{fmtMoney(t.amount.toString())}</span>
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Modal>
      <SaleReprintDialog receipt={receipt} onClose={() => setReceipt(null)} />
      <DebtStatement kind={isRec ? "receivable" : "payable"} person={statementFor} onClose={() => setStatementFor(null)} />
    </div>
  );
}

export default function CreditPage() {
  return <Suspense fallback={<Spinner />}><CreditContent /></Suspense>;
}
