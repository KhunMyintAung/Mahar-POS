"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Lock, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { api } from "@/lib/client";
import { useAttemptRef } from "@/lib/useAttemptRef";
import { fmtMoney } from "@/lib/format";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, StatCard, Money, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { PageHeader } from "@/components/PageHeader";
import { otherExpenseLabel, otherIncomeLabel } from "@/lib/incomeLabels";
import { NewSupplierModal, type Supplier } from "@/components/SupplierList";
import { SupplierPayments } from "@/components/SupplierPayments";
import { DayPicker, todayDate } from "@/components/DayPicker";
import { OtherDayConfirm } from "@/components/OtherDayConfirm";
import { canRecordOtherDay, canCancelEntry } from "@/lib/backdate";
import { PurchaseVoucherDialog } from "@/components/PurchaseVoucher";

interface Item {
  id: string; txnNo: string; type: string; categoryName?: string; amount: string;
  currency: string; date: string; description?: string; status: string; supplierName?: string;
  /** Set on the expense a stock purchase wrote: its line opens that purchase's voucher. */
  purchaseId?: string | null;
  /** Set on the expense of a supplier payment: the purchase it paid for. */
  fromPurchaseId?: string | null;
  /** Cancelled entries only: when, by whom and why. */
  cancelledAt?: string; cancelledBy?: string; cancelReason?: string;
}
/** Expense categories that are often money paid to a supplier: the form offers to name them. */
const SUPPLIER_KEYS = ["DAILY_SERVICE", "DAILY_SALE"];
const SEARCH_PAGE_SIZE = 100;
/** systemKey marks one of the eight standard daily categories: renamed, never deleted. */
interface Category { id: string; type: string; name: string; systemKey?: string | null }
interface Wallet { id: string; name: string; currency: string; currentBalance: string }
/** What the app already counts for a day, beside what was already entered by hand. */
interface AppMoney {
  date: string;
  repair: { amount: string; jobs: number; entered: string };
  sales: { amount: string; count: number; entered: string };
  /** Purchases paid from a wallet that day and not yet put into expense from the purchase. */
  purchases?: { txnNo: string; paid: string; supplier?: string | null }[];
}

/** Shown while a Daily Sale or Service Expense is entered on a day a purchase was paid from a
 *  wallet: that money already left with the purchase, so typing it again takes it out twice. */
function PurchasePaid({ money }: { money: AppMoney }) {
  const cur = useCurrency();
  const list = money.purchases ?? [];
  if (list.length === 0) return null;
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
      <p className="font-medium">{"Purchases paid this day:"}</p>
      <ul className="mt-1 space-y-0.5 tabular-nums">
        {list.map((p) => (
          <li key={p.txnNo}><span>{p.txnNo}</span>{p.supplier ? <span>{` · ${p.supplier}`}</span> : null} <b>{fmtMoney(p.paid, cur)}</b></li>
        ))}
      </ul>
      <p className="mt-1 text-xs">{"This money already left the wallet with the purchase, and a paid purchase goes into expense by itself. Do not add it again here, or it is counted twice."}</p>
    </div>
  );
}

/** Shown while Daily Service or Daily Sale income is entered: a day's total copied from a
 *  notebook often already holds repairs paid or sales rung up in the app, and would count them twice. */
function AlreadyCounted({ money, kind }: { money: AppMoney; kind: "DAILY_SERVICE" | "DAILY_SALE" }) {
  const cur = useCurrency();
  const part = kind === "DAILY_SERVICE" ? money.repair : money.sales;
  const fromApp = BigInt(part.amount);
  const entered = BigInt(part.entered);
  if (fromApp === 0n && entered === 0n) return null;
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
      <p className="font-medium">{"This day already has:"}</p>
      <ul className="mt-1 space-y-0.5 tabular-nums">
        {fromApp !== 0n && (
          <li>
            <span>{kind === "DAILY_SERVICE" ? "Repair money taken in the app" : "POS sales in the app"}</span>{" "}
            <b>{fmtMoney(part.amount, cur)}</b>{" "}
            <span>{`(${"jobs" in part ? part.jobs : part.count})`}</span>
          </li>
        )}
        {entered !== 0n && <li><span>{"Entered here already"}</span> <b>{fmtMoney(part.entered, cur)}</b></li>}
      </ul>
      <p className="mt-1 text-xs">{"Enter only money the app does not have yet, or Total Income counts it twice."}</p>
    </div>
  );
}


export default function IncomeExpensePage() {
  const cur = useCurrency();
  const [items, setItems] = useState<Item[] | null>(null);
  const [totals, setTotals] = useState({ income: "0", expense: "0", withdraw: "0" });
  // The day shown, or every day when "All dates" is picked.
  const [day, setDay] = useState(todayDate);
  const [allDates, setAllDates] = useState(false);
  // Tapping a card lists only that kind; tapping it again lists everything.
  const [typeFilter, setTypeFilter] = useState<"" | "INCOME" | "EXPENSE" | "WITHDRAW">("");
  const pickType = (t: "INCOME" | "EXPENSE" | "WITHDRAW") => {
    setSearchPage(1);
    setTypeFilter((cur) => (cur === t ? "" : t));
  };
  const [query, setQuery] = useState("");
  const [searchPage, setSearchPage] = useState(1);
  const [searchResult, setSearchResult] = useState<{ key: string; items: Item[]; total: number; error?: string } | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [showNew, setShowNew] = useNewModal();
  const [showCategories, setShowCategories] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<Category | null>(null);
  const [newCategory, setNewCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  // Categories window: the one being renamed, and the name being typed for each new one.
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [adding, setAdding] = useState<Record<string, string>>({ INCOME: "", EXPENSE: "" });
  const [busy, setBusy] = useState(false);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const { push } = useToast();
  const { hasPerm, defaultBranchId, featureEnabled, me } = useAuth();
  // Only the owner or an admin may record for another day, and is asked first.
  const otherDayOk = canRecordOtherDay(me?.user.roleName);
  // Cancelling is the owner's alone; everyone who can see the list sees what was cancelled.
  const canCancel = canCancelEntry(me?.user.roleName);
  const [showCancelled, setShowCancelled] = useState(false);
  const [cancelledItems, setCancelledItems] = useState<Item[] | null>(null);
  const [askDate, setAskDate] = useState<string | null>(null);
  const canSuppliers = featureEnabled("suppliers") && hasPerm("customer.view");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [newSupplier, setNewSupplier] = useState(false);
  const [showBySupplier, setShowBySupplier] = useState(false);

  // The stock purchase whose voucher is open (from its "Stock purchase PUR-…" line).
  const [voucherFor, setVoucherFor] = useState<string | null>(null);
  const [form, setForm] = useState({ type: "EXPENSE", categoryName: "", amount: "", walletId: "", date: "", description: "", reference: "", supplierId: "" });
  // The day's repair money / POS sales the app already counts, for the Daily Service / Daily Sale warning.
  const [appMoney, setAppMoney] = useState<AppMoney | null>(null);
  const searchTerm = query.trim();
  const searchParams = new URLSearchParams({ q: searchTerm, page: String(searchPage), pageSize: String(SEARCH_PAGE_SIZE) });
  if (!allDates) searchParams.set("date", day);
  if (showCancelled) searchParams.set("status", "REVERSED");
  else if (typeFilter) searchParams.set("type", typeFilter);
  const searchKey = searchParams.toString();
  const currentSearch = searchResult?.key === searchKey ? searchResult : null;

  const load = useCallback(() => {
    api<{ items: Item[]; totals: { income: string; expense: string; withdraw: string } }>(`/api/v1/income-expense?pageSize=100${allDates ? "" : `&date=${day}`}`)
      .then((d) => { setItems(d.items); setTotals(d.totals); })
      .catch((e) => push(e.message, "error"));
    api<Category[]>("/api/v1/categories").then(setCategories).catch(() => {});
    api<Wallet[]>("/api/v1/wallets").then(setWallets).catch(() => {});
    if (canSuppliers) api<{ contacts: Supplier[] }>("/api/v1/customers?type=SUPPLIER&pageSize=200").then((d) => setSuppliers(d.contacts)).catch(() => {});
  }, [push, day, allDates, canSuppliers]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!showCancelled || searchTerm) return;
    api<{ items: Item[] }>(`/api/v1/income-expense?status=REVERSED&pageSize=100${allDates ? "" : `&date=${day}`}`)
      .then((d) => setCancelledItems(d.items))
      .catch((e) => push(e.message, "error"));
  }, [showCancelled, day, allDates, push, items, searchTerm]);

  useEffect(() => {
    if (!searchTerm) return;
    let live = true;
    const timer = window.setTimeout(() => {
      api<{ items: Item[]; total: number }>(`/api/v1/income-expense?${searchKey}`)
        .then((result) => { if (live) setSearchResult({ key: searchKey, ...result }); })
        .catch((error: Error) => { if (live) setSearchResult({ key: searchKey, items: [], total: 0, error: error.message }); });
    }, 250);
    return () => { live = false; window.clearTimeout(timer); };
  }, [searchTerm, searchKey, items]);

  const moneyDay = form.date || todayDate();
  const wantsAppMoney = showNew && !!form.categoryName;
  useEffect(() => {
    if (!wantsAppMoney) return;
    let live = true;
    api<AppMoney>(`/api/v1/income-expense/app-money?date=${moneyDay}`)
      .then((d) => { if (live) setAppMoney(d); })
      .catch(() => {});
    return () => { live = false; };
  }, [wantsAppMoney, moneyDay, items]);

  /** Save, asking first when the date is not today. */
  function save() {
    if (form.date && form.date !== todayDate()) setAskDate(form.date);
    else void create();
  }

  const entryAttempt = useAttemptRef();
  async function create() {
    setAskDate(null);
    setBusy(true);
    try {
      let categoryName = form.categoryName;
      if (newCategory) {
        const category = await api<Category>("/api/v1/categories", {
          method: "POST",
          body: { type: form.type, name: newCategoryName.trim() },
        });
        categoryName = category.name;
      }
      await api("/api/v1/income-expense", {
        method: "POST",
        body: {
          branchId: defaultBranchId,
          type: form.type,
          categoryName,
          amount: form.amount,
          walletId: form.walletId,
          date: otherDayOk && form.date ? form.date : undefined,
          description: form.description || undefined,
          reference: form.reference || undefined,
          supplierId: offerSupplier && form.supplierId ? form.supplierId : undefined,
          clientRef: entryAttempt.clientRef(),
        },
      });
      entryAttempt.reset();
      push(`${form.type === "INCOME" ? "Income" : "Expense"} recorded`);
      setShowNew(false);
      setNewCategory(false);
      setNewCategoryName("");
      setForm({ ...form, amount: "", description: "", reference: "", supplierId: "" });
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function reverse() {
    if (!reverseId) return;
    setBusy(true);
    try {
      await api(`/api/v1/income-expense/${reverseId}/reverse`, { method: "POST", body: { reason: reverseReason } });
      push("Entry voided");
      setReverseId(null);
      setReverseReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Void failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function refreshCategories() {
    setCategories(await api<Category[]>("/api/v1/categories"));
  }

  async function renameCategory() {
    if (!renaming?.name.trim()) return;
    setBusy(true);
    try {
      await api("/api/v1/categories", { method: "PATCH", body: { id: renaming.id, name: renaming.name.trim() } });
      push("Renamed");
      setRenaming(null);
      await refreshCategories();
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function addCategory(type: "INCOME" | "EXPENSE") {
    const name = adding[type].trim();
    if (!name) return;
    setBusy(true);
    try {
      await api("/api/v1/categories", { method: "POST", body: { type, name } });
      push(`"${name}" added`);
      setAdding((a) => ({ ...a, [type]: "" }));
      await refreshCategories();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function removeCategory(category: Category) {
    setBusy(true);
    try {
      const result = await api<{ removed: boolean; keptForRecords: number }>(
        `/api/v1/categories?id=${encodeURIComponent(category.id)}`,
        { method: "DELETE" }
      );
      push(
        result.removed
          ? `"${category.name}" removed`
          : `"${category.name}" hidden — ${result.keptForRecords} record(s) still use it`
      );
      // Re-read rather than filtering locally: a used category is deactivated, not gone,
      // and the list must show what the server actually did.
      const fresh = await api<Category[]>("/api/v1/categories");
      setCategories(fresh);
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not remove", "error");
    } finally {
      setBusy(false);
      setConfirmRemove(null);
    }
  }

  const catOptions = categories.filter((c) => c.type === form.type);
  // A Daily Service or Daily Sale expense is often paid to a supplier: name them, so the month
  // adds up per supplier.
  const chosenKey = catOptions.find((c) => c.name === form.categoryName)?.systemKey;
  const offerSupplier = canSuppliers && form.type === "EXPENSE" && !newCategory && SUPPLIER_KEYS.includes(chosenKey ?? "");
  const warnKind = form.type === "INCOME" && !newCategory && (chosenKey === "DAILY_SERVICE" || chosenKey === "DAILY_SALE") ? chosenKey : null;
  const warnPurchase = form.type === "EXPENSE" && !newCategory && (chosenKey === "DAILY_SERVICE" || chosenKey === "DAILY_SALE");
  if (!items) return <Spinner />;
  const canSave =
    !!form.amount &&
    !!form.walletId &&
    (newCategory ? newCategoryName.trim().length > 0 : !!form.categoryName);

  const shownItems = searchTerm ? currentSearch?.items ?? [] : typeFilter ? items.filter((it) => it.type === typeFilter) : items;
  const shownCancelled = searchTerm ? currentSearch?.items ?? [] : cancelledItems;

  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <PageHeader
        title={<>Other income & expense</>}
        lead={<DayPicker day={day} allDates={allDates}
          onDay={(value) => { setDay(value); setSearchPage(1); }}
          onAllDates={(value) => { setAllDates(value); setSearchPage(1); }} />}
      >
        {hasPerm("income_expense.create") && <Button onClick={() => setShowNew(true)}><Plus size={16} className="mr-1 inline" />New entry</Button>}
        {hasPerm("income_expense.create") && <Button variant="secondary" onClick={() => setShowCategories(true)}>Categories</Button>}
        {hasPerm("income_expense.create") && canSuppliers && <Button variant="secondary" onClick={() => setShowBySupplier(true)}>By supplier</Button>}
      </PageHeader>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className={typeFilter === "INCOME" ? "h-full rounded-xl ring-2 ring-brand-500" : "h-full"}>
          <StatCard label={otherIncomeLabel(allDates ? "all" : day === todayDate() ? "today" : "day")} value={<Money value={totals.income} currency={cur} />} tone="green" onClick={() => pickType("INCOME")} sub={typeFilter === "INCOME" ? "Showing other income only" : "Not from till sales"} />
        </div>
        <div className={typeFilter === "EXPENSE" ? "h-full rounded-xl ring-2 ring-red-500" : "h-full"}>
          <StatCard label={otherExpenseLabel(allDates ? "all" : day === todayDate() ? "today" : "day")} value={<Money value={totals.expense} currency={cur} />} tone="red" onClick={() => pickType("EXPENSE")} sub={typeFilter === "EXPENSE" ? "Showing other expense only" : "Not the cost of goods sold"} />
        </div>
        <StatCard label="Income − expense" value={<Money value={(BigInt(totals.income) - BigInt(totals.expense)).toString()} currency={cur} />} tone={BigInt(totals.income) >= BigInt(totals.expense) ? "blue" : "red"} onClick={() => { setTypeFilter(""); setSearchPage(1); }} sub={typeFilter ? "Show all entries" : "Other income and expense only"} />
        <div className={typeFilter === "WITHDRAW" ? "h-full rounded-xl ring-2 ring-amber-500" : "h-full"}>
          <StatCard label="Withdrawals" value={<Money value={totals.withdraw ?? "0"} currency={cur} />} tone="amber" onClick={() => pickType("WITHDRAW")} sub={typeFilter === "WITHDRAW" ? "Show all entries" : "Owner withdrawals"} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input type="search" aria-label="Search entries" maxLength={160} placeholder="Search number, category, description or supplier"
            className="min-h-9! ps-8 text-sm" value={query} onChange={(event) => { setQuery(event.target.value); setSearchPage(1); }} />
        </div>
        <Button size="sm" variant={showCancelled ? "primary" : "secondary"} className="min-h-9 shrink-0 whitespace-nowrap" onClick={() => { setShowCancelled(!showCancelled); setSearchPage(1); }}>
          {showCancelled ? "Back to entries" : "Cancelled history"}
        </Button>
      </div>

      {searchTerm && !currentSearch ? <Spinner /> : currentSearch?.error && searchTerm ? (
        <Card><p role="alert" className="text-sm text-red-700 dark:text-red-300">{currentSearch.error}</p></Card>
      ) : showCancelled ? (
        !shownCancelled ? <Spinner /> : shownCancelled.length === 0 ? (
          <Card><Empty message={searchTerm ? "No matching entries" : allDates ? "Nothing has been cancelled" : "Nothing was cancelled for this day"} /></Card>
        ) : (
          <Table headers={["Txn", "Date", "Type", "Category", "Amount", "Cancelled", "Reason"]} rightAlign={[4]}>
            {shownCancelled.map((it) => (
              <tr key={it.id} className="text-gray-500 dark:text-zinc-400">
                <td className="px-2 py-1 text-xs">{it.txnNo}</td>
                <td className="px-2 py-1 text-xs">{it.date}</td>
                <td className="px-2 py-1"><span className="inline-flex whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold dark:bg-night-800">{it.type}</span></td>
                <td className="px-2 py-1">{it.categoryName ?? "—"}</td>
                <td className="px-2 py-1 text-right tabular-nums line-through"><Money value={it.amount} currency={it.currency} sign={it.type === "INCOME" ? "+" : "-"} /></td>
                <td className="px-2 py-1 text-xs">
                  {it.cancelledAt ? new Date(it.cancelledAt).toLocaleString() : "—"}
                  {it.cancelledBy && <div className="font-semibold text-gray-700 dark:text-zinc-200">{it.cancelledBy}</div>}
                </td>
                <td className="px-2 py-1 text-xs">{it.cancelReason ?? "—"}</td>
              </tr>
            ))}
          </Table>
        )
      ) : (<>
      {typeFilter && (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-gray-600 dark:text-zinc-300">Showing {typeFilter === "INCOME" ? "income" : typeFilter === "EXPENSE" ? "expense" : "withdrawals"} only</span>
          <button type="button" className="inline-flex min-h-9 items-center font-medium text-brand-600 dark:text-brand-300 hover:underline" onClick={() => { setTypeFilter(""); setSearchPage(1); }}>Show all</button>
        </div>
      )}

      {shownItems.length === 0 ? (
        <Card><Empty message={searchTerm ? "No matching entries" : allDates ? "No other income or expense yet" : "No other income or expense on this day"} actionLabel={!searchTerm && hasPerm("income_expense.create") ? "New entry" : undefined} onAction={() => setShowNew(true)} /></Card>
      ) : (
        <Table headers={["Txn", "Date", "Type", "Category", "Description", "Amount", ""]} rightAlign={[5]}>
          {shownItems.map((it) => (
            <tr key={it.id}>
              <td className="px-2 py-1 text-xs">{it.txnNo}</td>
              <td className="px-2 py-1 text-xs">{it.date}</td>
              <td className="px-2 py-1">
                <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${it.type === "INCOME" ? "bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300"}`}>{it.type}</span>
              </td>
              <td className="px-2 py-1">{it.categoryName ?? "—"}</td>
              <td className="px-2 py-1 text-xs">
                {it.supplierName && <span className="font-semibold text-gray-700 dark:text-zinc-200">{it.supplierName}</span>}
                {it.supplierName && it.description && " · "}
                {(it.purchaseId || it.fromPurchaseId) && hasPerm("purchase.view")
                  ? <button type="button" className="text-left text-brand-600 dark:text-brand-300 hover:underline" onClick={() => setVoucherFor((it.purchaseId || it.fromPurchaseId)!)}>{it.description ?? "Purchase voucher"}</button>
                  : it.description ?? (it.supplierName ? "" : "—")}
              </td>
              <td className={`px-2 py-1 text-right font-medium tabular-nums ${it.type === "INCOME" ? "text-brand-600 dark:text-brand-300" : "text-red-600 dark:text-red-400"}`}>
                <Money value={it.amount} currency={it.currency} sign={it.type === "INCOME" ? "+" : "-"} />
              </td>
              <td className="px-2 py-1">
                {it.status === "COMPLETED" && canCancel && (
                  <Button size="sm" variant="ghost" onClick={() => setReverseId(it.id)}>Cancel entry</Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      </>)}
      {searchTerm && currentSearch && currentSearch.total > SEARCH_PAGE_SIZE && (
        <div className="flex items-center justify-end gap-2 text-xs tabular-nums">
          <Button size="sm" variant="secondary" className="min-h-9 min-w-9 px-0" aria-label="Previous page" disabled={searchPage === 1} onClick={() => setSearchPage((page) => page - 1)}><ChevronLeft size={15} /></Button>
          <span>{searchPage} / {Math.ceil(currentSearch.total / SEARCH_PAGE_SIZE)}</span>
          <Button size="sm" variant="secondary" className="min-h-9 min-w-9 px-0" aria-label="Next page" disabled={searchPage * SEARCH_PAGE_SIZE >= currentSearch.total} onClick={() => setSearchPage((page) => page + 1)}><ChevronRight size={15} /></Button>
        </div>
      )}

      <PurchaseVoucherDialog purchaseId={voucherFor} onClose={() => setVoucherFor(null)} />

      <Modal open={showCategories} onClose={() => setShowCategories(false)} title="Categories"
        footer={<Button variant="secondary" onClick={() => setShowCategories(false)}>Close</Button>}>
        <div className="space-y-3">
          {(["INCOME", "EXPENSE"] as const).map((type) => {
            const list = categories.filter((c) => c.type === type);
            return (
              <div key={type}>
                <h4 className="mb-2 text-xs font-semibold uppercase text-gray-500 dark:text-zinc-400">
                  {type === "INCOME" ? "Income" : "Expense"}
                </h4>
                {list.length === 0 ? (
                  <p className="text-sm text-gray-500 dark:text-zinc-400">None yet.</p>
                ) : (
                  <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 dark:divide-night-750 dark:border-night-750">
                    {list.map((category) => (
                      <div key={category.id} className="flex min-h-11 items-center justify-between gap-2 px-2.5 py-1">
                        {renaming?.id === category.id ? (
                          <>
                            <input
                              autoFocus
                              value={renaming.name}
                              onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                              onKeyDown={(e) => { if (e.key === "Enter") renameCategory(); if (e.key === "Escape") setRenaming(null); }}
                              className="min-h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400"
                            />
                            <Button size="sm" disabled={busy || !renaming.name.trim()} onClick={renameCategory}>Save</Button>
                            <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
                          </>
                        ) : (
                          <>
                            <span className="flex min-w-0 items-center gap-1.5 text-sm">
                              {category.systemKey && <Lock size={13} className="shrink-0 text-gray-400" aria-label="Standard category" />}
                              <span className="truncate">{category.name}</span>
                            </span>
                            <span className="flex shrink-0 gap-1">
                              <Button variant="ghost" size="sm" className="min-h-9 min-w-9 px-0" disabled={busy} aria-label={`Rename ${category.name}`} onClick={() => setRenaming({ id: category.id, name: category.name })}>
                                <Pencil size={15} />
                              </Button>
                              {!category.systemKey && (
                                <Button variant="secondary" size="sm" className="min-h-9 min-w-9 px-0" disabled={busy} aria-label={`Delete ${category.name}`} onClick={() => setConfirmRemove(category)}>
                                  <Trash2 size={15} />
                                </Button>
                              )}
                            </span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex gap-1.5">
                  <input
                    value={adding[type]}
                    onChange={(e) => setAdding((a) => ({ ...a, [type]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === "Enter") addCategory(type); }}
                    placeholder={type === "INCOME" ? "New income category" : "New expense category"}
                    className="min-h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400"
                  />
                  <Button size="sm" variant="secondary" className="min-h-9 shrink-0 whitespace-nowrap" disabled={busy || !adding[type].trim()} onClick={() => addCategory(type)}>
                    <Plus size={14} className="mr-1 inline" />Add
                  </Button>
                </div>
              </div>
            );
          })}
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            The eight standard daily categories can be renamed but not deleted. Renaming moves past entries to the new name. A deleted category&apos;s past entries keep its name.
          </p>
        </div>
      </Modal>

      <Modal open={Boolean(confirmRemove)} onClose={() => setConfirmRemove(null)} title="Remove category"
        footer={confirmRemove && (<>
          <Button variant="secondary" onClick={() => setConfirmRemove(null)}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => removeCategory(confirmRemove)}>{busy ? "Removing…" : "Remove"}</Button>
        </>)}>
        {confirmRemove && (
          <div className="space-y-3">
            <p className="text-sm">
              {`Remove ${confirmRemove.name}? It will stop appearing when you record income or expense. Entries already filed under it are not changed.`}
            </p>
          </div>
        )}
      </Modal>

      <Modal open={showNew} onClose={() => setShowNew(false)} title="New income / expense"
        footer={<>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button onClick={save} disabled={busy || !canSave}>Save</Button>
        </>}>
        <div className="space-y-3">
          <Select
            label="Type"
            value={form.type}
            onChange={(e) => {
              setForm({ ...form, type: e.target.value, categoryName: "" });
              setNewCategory(false);
              setNewCategoryName("");
            }}
          >
            <option value="INCOME">Income</option>
            <option value="EXPENSE">Expense</option>
          </Select>
          <div className="grid gap-3 sm:grid-cols-2">
            {newCategory ? (
              <Input
                label="New category name"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                autoFocus
              />
            ) : (
            <Select
              label="Category"
              value={form.categoryName}
              onChange={(e) => {
                if (e.target.value === "__new__") {
                  setNewCategory(true);
                  setForm({ ...form, categoryName: "" });
                } else {
                  setForm({ ...form, categoryName: e.target.value });
                }
              }}
            >
              <option value="">Select…</option>
              {catOptions.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              <option value="__new__">+ Add new category</option>
            </Select>
            )}
            {otherDayOk && <Input label="Date" type="date" max={todayDate()} value={form.date || todayDate()} onChange={(e) => setForm({ ...form, date: e.target.value })} />}
          </div>
          {newCategory && (
            <button
              type="button"
              className="inline-flex min-h-9 items-center text-left text-sm font-medium text-brand-600 hover:underline dark:text-brand-300"
              onClick={() => {
                setNewCategory(false);
                setNewCategoryName("");
              }}
            >
              Choose an existing category
            </button>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} inputMode="decimal" />
            <Select label="Wallet" value={form.walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
              <option value="">Select…</option>
              {wallets.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)} {w.currency})</option>)}
            </Select>
          </div>
          {offerSupplier && (
            <div>
              <Select label="Supplier" value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
                <option value="">No supplier</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              {hasPerm("customer.manage") && (
                <button type="button" onClick={() => setNewSupplier(true)} className="mt-0.5 inline-flex min-h-9 items-center text-xs font-semibold text-brand-600 dark:text-brand-300 hover:underline">
                  + New supplier
                </button>
              )}
            </div>
          )}
          <Input label="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          {warnKind && appMoney && appMoney.date === (form.date || todayDate()) && <AlreadyCounted money={appMoney} kind={warnKind} />}
          {warnPurchase && appMoney && appMoney.date === (form.date || todayDate()) && <PurchasePaid money={appMoney} />}
        </div>
      </Modal>

      <OtherDayConfirm date={askDate} busy={busy} onCancel={() => setAskDate(null)} onConfirm={() => void create()} />

      <SupplierPayments open={showBySupplier} onClose={() => setShowBySupplier(false)} />

      <NewSupplierModal
        open={newSupplier}
        onClose={() => setNewSupplier(false)}
        onCreated={(sup) => {
          setNewSupplier(false);
          setSuppliers((list) => [...list, sup].sort((a, b) => a.name.localeCompare(b.name)));
          setForm((f) => ({ ...f, supplierId: sup.id }));
        }}
      />

      <Modal open={!!reverseId} onClose={() => setReverseId(null)} title="Cancel entry"
        footer={<>
          <Button variant="secondary" onClick={() => setReverseId(null)}>Keep it</Button>
          <Button variant="danger" onClick={reverse} disabled={busy || reverseReason.trim().length < 3}>Yes, cancel it</Button>
        </>}>
        <div className="space-y-3">
          <div className="rounded-xl border border-red-300 bg-red-50 p-3 dark:border-red-500/40 dark:bg-red-500/10">
            <div className="text-sm font-bold text-red-700 dark:text-red-300">Danger zone — owner only</div>
            <p className="mt-1 text-sm text-red-700 dark:text-red-300">This cancels the entry and puts its money back in the wallet. It cannot be undone; it stays in the cancelled history with your reason.</p>
          </div>
          <Input label="Reason (required)" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} />
        </div>
      </Modal>
    </div>
  );
}
