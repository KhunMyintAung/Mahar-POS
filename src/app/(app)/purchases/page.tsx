"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, Search, Trash2, X } from "lucide-react";
import { api } from "@/lib/client";
import { useAttemptRef } from "@/lib/useAttemptRef";
import { fmtMoney, fmtDateTime } from "@/lib/format";
import { Button, Card, Input, Select, Modal, Spinner, Badge, Table, Empty, cn, useToast } from "@/components/ui";
import { Paginated } from "@/components/Pager";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { duplicateImei, splitImeis } from "@/lib/imeiInput";
import { PageHeader } from "@/components/PageHeader";
import { NewSupplierModal, SupplierList, type Supplier, type SupplierTotals } from "@/components/SupplierList";
import { DayPicker, todayDate } from "@/components/DayPicker";
import { PurchaseVoucherDialog } from "@/components/PurchaseVoucher";
import { ContactCsvTools } from "@/components/ContactCsv";
import { NewTradeInModal, TradeInList } from "@/components/TradeIn";
import { QuickItemModal } from "@/components/QuickItemModal";
import { itemMatchesQuery } from "@/lib/itemMaster";
import { purchaseLineChosen, purchaseLineDefault, purchasePurposeAsk, type PurchaseLine } from "@/lib/purchasePurpose";


interface Purchase {
  id: string; txnNo: string; date: string; total: string; paidAmount: string;
  paymentStatus: string; status: string; supplierId?: string | null; supplierName?: string; createdAt: string;
  /** A second-hand phone bought from a customer. */
  tradeIn?: boolean;
  /** The expense it was recorded as, if any: goods to sell or repair parts. */
  expenseLine?: "SALE" | "SERVICE" | null;
  /** Its own expense record exists (from "Add to expense"), so it can be voided. */
  expenseVoidable?: boolean;
  /** What it was bought for; on credit, its expense goes in on that side as the supplier is paid. */
  line?: "SALE" | "SERVICE" | null;
  lines: { id: string; quantity: number; unitCost: string; item: { name: string } }[];
}
interface Item { id: string; name: string; sku: string; barcode?: string | null; costPrice: string; trackSerial?: boolean; trackStock?: boolean; model?: string | null; labelName?: string | null; compatibleModels?: string[]; extraBarcodes?: string[]; category?: { name: string; parentName?: string | null } | null }
interface Wallet { id: string; name: string; currency: string; currentBalance: string }
/** imeiText: for an IMEI-tracked phone, the IMEIs as typed or scanned; the quantity follows it. */
/** foc: given free by the supplier with the order — stock comes in at no cost. */
/** expiresAt: the best-before printed on this delivery (a mini mart); it becomes the item's. */
interface Line { itemId: string; quantity: number; unitPrice: string; imeiText?: string; foc?: boolean; paidPrice?: string; expiresAt?: string }
type PayMode = "full" | "none" | "part";
/** What the purchase is for: goods to sell (Daily Sale Expense) or repair parts (Daily Service Expense). */
type ExpenseLine = "SALE" | "SERVICE";

const blankForm = { supplierId: "", discount: "", partPaid: "", walletId: "", dueDate: "" };
const num = (v: string) => parseFloat(v.replace(/,/g, "")) || 0;

export default function PurchasesPage() {
  const cur = useCurrency();
  const [purchases, setPurchases] = useState<Purchase[] | null>(null);
  // The purchase whose voucher is open.
  const [voucherFor, setVoucherFor] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [showNew, setShowNew] = useNewModal();
  const [cancelTarget, setCancelTarget] = useState<Purchase | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const { hasPerm, defaultBranchId, phoneShop, featureEnabled, me } = useAuth();
  const purposeAsk = purchasePurposeAsk({ category: me?.modules.category, phoneShop });
  const [askPurpose, setAskPurpose] = useState(false);
  const saving = useRef(false);
  // Suppliers live here, beside what was bought from them: a tab of their own, a supplier's
  // purchases one tap away, and a new supplier added from the purchase form itself.
  const canSuppliers = featureEnabled("suppliers") && hasPerm("customer.view");
  const [tab, setTab] = useState<"purchases" | "suppliers" | "tradein">("purchases");
  // Trade-in: second-hand phones bought from customers, checked (QC) before they are sold.
  const [showTradeIn, setShowTradeIn] = useState(false);
  const [tradeInKey, setTradeInKey] = useState(0);
  // The supplier whose purchases are shown (by id, so a link with ?supplier= works before the
  // supplier list has loaded).
  const [supplierFilterId, setSupplierFilterId] = useState("");
  const [newSupplier, setNewSupplier] = useState(false);
  // The day shown (today to start with), or every day. Suppliers' totals follow it too.
  const [day, setDay] = useState(todayDate);
  const [allDates, setAllDates] = useState(false);
  const inPeriod = (date: string) => allDates || date === day;
  // The Suppliers tab has no day picker, so it always shows everything bought from each
  // supplier (a day's totals there read as 0 for anyone not dealt with today).
  const supplierAllTime = allDates || tab === "suppliers";
  // Expense entries paid to a supplier (Income & Expense), added into that supplier's total.
  const canExpenses = hasPerm("income_expense.view");
  const [supplierExpense, setSupplierExpense] = useState<Map<string, bigint>>(new Map());

  const [lines, setLines] = useState<Line[]>([]);
  const [form, setForm] = useState(blankForm);
  const [payMode, setPayMode] = useState<PayMode>("full");
  const [forLine, setForLine] = useState<ExpenseLine | "">("");
  const [query, setQuery] = useState("");
  // Finding a purchase in the list: by voucher, supplier or item, and by whether it is paid.
  const [listQuery, setListQuery] = useState("");
  const [payFilter, setPayFilter] = useState<"all" | "PAID" | "due">("all");
  // A page that fits the screen: fewer on a phone, more on a wide monitor.
  const [pageSize, setPageSize] = useState(20);
  useEffect(() => {
    const fit = () => setPageSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // A part on the supplier's slip that is not in Items yet: made here, then put on the list.
  const [quickItem, setQuickItem] = useState<string | null>(null);
  const canMakeItems = hasPerm("item.manage");

  const load = useCallback(() => {
    api<{ purchases: Purchase[] }>("/api/v1/purchases?pageSize=1000")
      .then((d) => setPurchases(d.purchases))
      .catch((e) => push(e.message, "error"));
    api<{ items: Item[] }>("/api/v1/items?pageSize=1000&active=1").then((d) => setItems(d.items.filter((it) => it.trackStock !== false))).catch(() => {});
    api<Wallet[]>("/api/v1/wallets").then(setWallets).catch(() => {});
    api<{ contacts: Supplier[] }>("/api/v1/customers?type=SUPPLIER&pageSize=200")
      .then((d) => setSuppliers(d.contacts)).catch(() => {});
  }, [push]);
  useEffect(load, [load]);

  // ?tab=suppliers (the old Suppliers page lands here), ?supplier=<id> (a supplier's purchases),
  // and ?newSupplier=1. Read once from the URL, like useNewModal, so the page stays static.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("tab") === "suppliers") setTab("suppliers");
      if (sp.get("tab") === "tradein") setTab("tradein");
      const purchase = sp.get("purchase");
      if (purchase) setVoucherFor(purchase);
      if (sp.get("newSupplier") === "1") setNewSupplier(true);
      // A supplier's purchases opened from elsewhere: all of them, not just today's.
      if (sp.get("supplier")) setAllDates(true);
      setSupplierFilterId(sp.get("supplier") ?? "");
    }, 0);
    return () => window.clearTimeout(t);
  }, []);
  const supplierFilter = suppliers.find((x) => x.id === supplierFilterId) ?? null;

  useEffect(() => {
    if (!canExpenses) return;
    let live = true;
    api<{ suppliers: { supplierId: string; total: string }[] }>(`/api/v1/income-expense/suppliers?${supplierAllTime ? "all=1" : `date=${day}`}`)
      .then((d) => { if (live) setSupplierExpense(new Map(d.suppliers.map((r) => [r.supplierId, BigInt(r.total)]))); })
      .catch(() => {});
    return () => { live = false; };
  }, [canExpenses, day, supplierAllTime]);

  const supplierTotals = useMemo(() => {
    const m = new Map<string, SupplierTotals>();
    const blank = { count: 0, total: 0n, unpaid: 0n, expense: 0n };
    for (const p of purchases ?? []) {
      if (!p.supplierId || p.status === "CANCELLED" || !(supplierAllTime || p.date === day)) continue;
      const t = m.get(p.supplierId) ?? blank;
      const total = BigInt(p.total);
      const left = total - BigInt(p.paidAmount);
      m.set(p.supplierId, { ...t, count: t.count + 1, total: t.total + total, unpaid: t.unpaid + (left > 0n ? left : 0n) });
    }
    for (const [id, expense] of supplierExpense) m.set(id, { ...(m.get(id) ?? blank), expense });
    return m;
  }, [purchases, supplierExpense, day, supplierAllTime]);
  const basePurchases = (purchases ?? []).filter((p) => inPeriod(p.date) && (!supplierFilterId || p.supplierId === supplierFilterId));
  const shownPurchases = basePurchases
    .filter((p) => {
      if (payFilter === "PAID" && (p.status === "CANCELLED" || p.paymentStatus !== "PAID")) return false;
      if (payFilter === "due" && (p.status === "CANCELLED" || p.paymentStatus === "PAID")) return false;
      const q = listQuery.trim().toLowerCase();
      return !q || p.txnNo.toLowerCase().includes(q) || (p.supplierName ?? "").toLowerCase().includes(q)
        || p.lines.some((l) => l.item.name.toLowerCase().includes(q));
    })
    // Newest first, whatever order they arrived in.
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const listFiltered = Boolean(listQuery.trim()) || payFilter !== "all";
  // What the list on screen adds up to (cancelled purchases left out).
  const summary = (() => {
    let count = 0, total = 0n, paidSum = 0n, due = 0n, dueCount = 0;
    for (const p of shownPurchases) {
      if (p.status === "CANCELLED") continue;
      count += 1;
      total += BigInt(p.total);
      paidSum += BigInt(p.paidAmount);
      const left = BigInt(p.total) - BigInt(p.paidAmount);
      if (left > 0n) { due += left; dueCount += 1; }
    }
    return { count, total, paidSum, due, dueCount };
  })();

  const mmkWallets = wallets.filter((w) => w.currency === cur);
  // The first cash wallet is picked until the user chooses another, also when the form opens from ?new=1.
  const walletId = form.walletId || mmkWallets[0]?.id || "";
  const itemById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return items
      .filter((it) => itemMatchesQuery(q, it))
      .slice(0, 8);
  }, [items, query]);

  const subtotal = lines.reduce((a, l) => a + l.quantity * num(l.unitPrice), 0);
  const total = Math.max(0, subtotal - num(form.discount));
  const paid = payMode === "full" ? total : payMode === "none" ? 0 : Math.min(num(form.partPaid), total);
  const unpaid = total - paid;

  function openNew(supplier?: Supplier) {
    setLines([]); setForm({ ...blankForm, supplierId: supplier?.id ?? "" }); setPayMode("full"); setForLine(""); setQuery(""); setAskPurpose(false);
    setShowNew(true);
  }

  /** Picking an item already on the list adds one more instead of a second row. */
  function addItem(it: Item) {
    setLines((prev) => prev.some((l) => l.itemId === it.id)
      // A tracked phone is counted from its IMEIs, so picking it again just keeps its row.
      ? prev.map((l) => l.itemId === it.id && !it.trackSerial ? { ...l, quantity: l.quantity + 1 } : l)
      : [...prev, {
          itemId: it.id, quantity: it.trackSerial ? 0 : 1,
          unitPrice: (Number(BigInt(it.costPrice)) / 100).toString(),
          ...(it.trackSerial ? { imeiText: "" } : {}),
        }]);
    setQuery("");
  }

  function setImeis(i: number, text: string) {
    setLine(i, { imeiText: text, quantity: splitImeis(text).length });
  }

  function setLine(i: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, j) => j === i ? { ...l, ...patch } : l));
  }

  const imeiProblem = lines.map((l) => {
    if (l.imeiText === undefined) return "";
    const list = splitImeis(l.imeiText);
    if (list.length === 0) return `Enter the IMEIs of ${itemById.get(l.itemId)?.name ?? "the phones"}`;
    const dup = duplicateImei(list);
    return dup ? `IMEI ${dup} is entered twice` : "";
  }).find(Boolean);
  const problem =
    lines.length === 0 ? "Add at least one item"
    : imeiProblem ? imeiProblem
    : lines.some((l) => !l.foc && !num(l.unitPrice)) ? "Enter a cost for every item, or tick FOC"
    : paid > 0 && !walletId ? "Choose the wallet you paid from"
    : unpaid > 0 && !form.supplierId ? "Choose a supplier for the unpaid amount"
    : purposeAsk === "inline" && !forLine && !suppliers.find((s) => s.id === form.supplierId)?.supplierType ? "Choose Sale or Service"
    : "";

  // Purchases whose full item list is opened in the table.
  const [openLines, setOpenLines] = useState<Set<string>>(new Set());

  async function addPurchaseExpense(ask: { id: string; total: string; line: ExpenseLine }, auto = false) {
    try {
      await api(`/api/v1/purchases/${ask.id}/expense`, { method: "POST", body: { line: ask.line } });
      push(`${fmtMoney(ask.total)} added to expense${auto ? " (auto)" : ""}`);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not add to expense", "error");
    }
  }

  // "Add to expense" pressed by mistake: void that expense record (no money moves).
  const [voidExpense, setVoidExpense] = useState<Purchase | null>(null);
  const [voidReason, setVoidReason] = useState("");
  async function confirmVoidExpense() {
    if (!voidExpense) return;
    setBusy(true);
    try {
      await api(`/api/v1/purchases/${voidExpense.id}/expense/void`, { method: "POST", body: { reason: voidReason } });
      push(`${voidExpense.txnNo} taken out of expense`);
      setVoidExpense(null); setVoidReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const purchaseAttempt = useAttemptRef();
  async function create(line: PurchaseLine) {
    if (saving.current) return;
    saving.current = true;
    setAskPurpose(false);
    setBusy(true);
    try {
      const saved = await api<{ id: string; txnNo: string; total: string }>("/api/v1/purchases", {
        method: "POST",
        body: {
          branchId: defaultBranchId,
          supplierId: form.supplierId || undefined,
          lines: lines.map((l) => ({
            itemId: l.itemId, quantity: l.quantity, unitPrice: l.foc ? "0" : l.unitPrice,
            ...(l.imeiText === undefined ? {} : { imeis: splitImeis(l.imeiText) }),
            ...(l.expiresAt ? { expiresAt: l.expiresAt } : {}),
          })),
          discount: String(num(form.discount)),
          paidAmount: String(paid),
          walletId: paid > 0 ? walletId : undefined,
          dueDate: unpaid > 0 && form.dueDate ? form.dueDate : undefined,
          line,
          clientRef: purchaseAttempt.clientRef(),
        },
      });
      purchaseAttempt.reset();
      // The answer just given becomes this supplier's type, so it is not asked again.
      const chosenSupplier = suppliers.find((x) => x.id === form.supplierId);
      if (chosenSupplier && !chosenSupplier.supplierType) {
        api(`/api/v1/customers/${chosenSupplier.id}`, { method: "PATCH", body: { supplierType: line } }).catch(() => {});
      }
      push("Purchase recorded — stock updated");
      // Expense is money paid: only what was paid now. What is owed goes into expense
      // as the supplier is paid, so a purchase on credit asks nothing here.
      // A purchase is stock in, so money out: its paid cost always goes into expense. To
      // add stock without an expense, use Items -> Manual adjustment instead.
      if (paid > 0) {
        addPurchaseExpense({ id: saved.id, total: String(Math.round(paid * 100)), line }, true);
      }
      setShowNew(false);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function confirmPurchase() {
    // A chosen supplier decides the side by its type — no asking. Only a purchase
    // with no supplier still asks (phone shop popup / inline choice).
    const supplier = suppliers.find((s) => s.id === form.supplierId);
    const fromSupplier = supplier ? purchaseLineDefault(forLine, supplier.supplierType) : null;
    if (fromSupplier) { void create(fromSupplier); return; }
    // Supplier with no type set: always ask, whatever the shop kind.
    if (supplier && purposeAsk !== "inline") { setAskPurpose(true); return; }
    if (purposeAsk === "popup") { setAskPurpose(true); return; }
    void create(purposeAsk === "hidden" ? "SALE" : purchaseLineChosen(forLine));
  }

  async function cancel() {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await api(`/api/v1/purchases/${cancelTarget.id}/cancel`, { method: "POST", body: { reason } });
      push("Purchase cancelled");
      setCancelTarget(null); setReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!purchases) return <Spinner />;

  const dueOf = (p: Purchase) => BigInt(p.total) - BigInt(p.paidAmount);
  const itemNames = (p: Purchase) => p.lines.map((l) => `${l.item.name}×${l.quantity}${BigInt(l.unitCost) === 0n ? " (FOC)" : ""}`);
  const statusCell = (p: Purchase) => (
    <>
      <Badge status={p.status === "CANCELLED" ? "CANCELLED" : p.paymentStatus} />
      {p.status !== "CANCELLED" && dueOf(p) > 0n && (
        <div className="mt-0.5 whitespace-nowrap text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-400">ကျန် {fmtMoney(dueOf(p))}</div>
      )}
    </>
  );
  const rowActions = (p: Purchase) => (
    <div className="flex flex-wrap justify-end gap-1">
      <Button size="sm" variant="secondary" className="min-h-9 sm:min-h-8" onClick={() => setVoucherFor(p.id)}>Voucher</Button>
      {/* No "Add to expense" here: a paid purchase goes into expense by itself when
          it is saved, and pressing it on an older day changed reports already given
          (the shop asked for it to be removed). A mistaken one can be voided. */}
      {p.expenseVoidable && hasPerm("purchase.cancel") && (
        <Button size="sm" variant="ghost" className="min-h-9 sm:min-h-8" onClick={() => { setVoidReason(""); setVoidExpense(p); }}>Void expense</Button>
      )}
      {p.status === "COMPLETED" && hasPerm("purchase.cancel") && (
        <Button size="sm" variant="ghost" className="min-h-9 sm:min-h-8" onClick={() => setCancelTarget(p)}>Cancel</Button>
      )}
    </div>
  );

  const pageTabs = [
    ["purchases", "Purchases"],
    ...(canSuppliers ? [["suppliers", "Suppliers"]] : []),
    ...(phoneShop ? [["tradein", "Trade-in"]] : []),
  ] as ["purchases" | "suppliers" | "tradein", string][];

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      <PageHeader
        title={<>Purchases</>}
        lead={(canSuppliers || phoneShop) && (
          <div className="flex shrink-0 gap-1 rounded-lg bg-gray-100 p-0.5 dark:bg-night-800">
            {pageTabs.map(([k, label]) => (
              <button key={k} type="button" onClick={() => setTab(k)} className={cn("min-h-9 whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-medium transition sm:px-3", tab === k ? "bg-white shadow-sm dark:bg-night-700 dark:text-zinc-50" : "text-gray-500 hover:text-gray-700 dark:text-zinc-400 dark:hover:text-zinc-200")}>
                {label}
                {k === "suppliers" && <span className="ml-1.5 text-xs tabular-nums text-gray-400">{suppliers.length}</span>}
              </button>
            ))}
          </div>
        )}
      >
        {tab === "suppliers" && <ContactCsvTools type="SUPPLIER" label="Suppliers" onDone={load} />}
        {tab === "suppliers" && hasPerm("customer.manage") && (
          <Button variant={hasPerm("purchase.create") ? "secondary" : "primary"} onClick={() => setNewSupplier(true)}><Plus size={16} className="mr-1 inline" />New supplier</Button>
        )}
        {phoneShop && tab === "tradein" && hasPerm("purchase.create") && (
          <Button onClick={() => setShowTradeIn(true)}><Plus size={16} className="mr-1 inline" />Trade-in phone</Button>
        )}
        {hasPerm("purchase.create") && tab !== "tradein" && (
          <Button onClick={() => openNew(tab === "purchases" ? supplierFilter ?? undefined : undefined)}><Plus size={16} className="mr-1 inline" />New purchase</Button>
        )}
      </PageHeader>

      {tab === "purchases" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <DayPicker day={day} allDates={allDates} onDay={setDay} onAllDates={setAllDates} />
          <div className="relative min-w-36 flex-1 basis-36 sm:max-w-56">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="search" value={listQuery} onChange={(e) => setListQuery(e.target.value)}
              placeholder="ဘောင်ချာ၊ ကုန်သွင်းသူ၊ ပစ္စည်း ရှာရန်" aria-label="အဝယ် ရှာရန်"
              className="min-h-9 w-full rounded-lg border border-gray-300 bg-white pl-8 pr-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 [&::-webkit-search-cancel-button]:hidden"
            />
          </div>
          {suppliers.length > 0 && (
            <select
              value={supplierFilterId} onChange={(e) => setSupplierFilterId(e.target.value)} aria-label="ကုန်သွင်းသူ ရွေးရန်"
              className="min-h-9 min-w-0 max-w-40 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400"
            >
              <option value="">ကုန်သွင်းသူ အားလုံး</option>
              {suppliers.map((sup) => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
            </select>
          )}
          <div className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:overflow-visible sm:px-0 sm:pb-0">
            {([["all", "အားလုံး"], ["PAID", "ရှင်းပြီး"], ["due", "ကျန်ငွေရှိ"]] as const).map(([v, label]) => (
              <Button key={v} size="sm" variant={payFilter === v ? "primary" : "secondary"}
                className="min-h-9 shrink-0 whitespace-nowrap px-2.5 sm:min-h-8" onClick={() => setPayFilter(v)}>
                {label}
              </Button>
            ))}
          </div>
          {/* What is on screen, in one line: count, bought, paid, and what is still owed. */}
          <span className="basis-full text-xs tabular-nums text-gray-500 dark:text-zinc-400 sm:ml-auto sm:basis-auto">
            {summary.count} ခု · စုစုပေါင်း <b className="text-sm text-gray-900 dark:text-zinc-100">{fmtMoney(summary.total)}</b>
            {" "}· ရှင်းပြီး {fmtMoney(summary.paidSum)}
            {summary.due > 0n && (
              <> · <button type="button" onClick={() => setPayFilter("due")} className="min-h-9 font-semibold text-amber-700 hover:underline dark:text-amber-400 sm:min-h-0">
                မရှင်းရသေး {summary.dueCount} ခု · {fmtMoney(summary.due)}
              </button></>
            )}
          </span>
        </div>
      )}

      {tab === "tradein" ? (
        <TradeInList wallets={wallets} reloadKey={tradeInKey} canAct={hasPerm("purchase.create")} />
      ) : tab === "suppliers" ? (
        <SupplierList
          suppliers={suppliers}
          totals={supplierTotals}
          onShowPurchases={(sup) => { setSupplierFilterId(sup.id); setTab("purchases"); }}
          onNewPurchase={hasPerm("purchase.create") ? (sup) => openNew(sup) : undefined}
          onAdd={hasPerm("customer.manage") ? () => setNewSupplier(true) : undefined}
        />
      ) : (<>
      {supplierFilter && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex min-h-9 max-w-full items-center gap-1 whitespace-nowrap rounded-full bg-brand-600 py-1 pl-3 pr-1 font-medium text-white">
            <span className="min-w-0 truncate">{supplierFilter.name}</span>
            <button type="button" aria-label="Show all suppliers" onClick={() => setSupplierFilterId("")} className="-my-1 grid min-h-9 min-w-9 place-items-center rounded-full hover:bg-white/20 sm:min-h-0 sm:min-w-0 sm:p-0.5"><X size={14} /></button>
          </span>
          {(() => {
            const t = supplierTotals.get(supplierFilter.id);
            return t && (
              <span className="tabular-nums text-gray-500 dark:text-zinc-400">
                {`Bought ${fmtMoney(t.total.toString())}`}
                {t.expense > 0n && ` · ${`Expense ${fmtMoney(t.expense.toString())}`}`}
                {t.unpaid > 0n && <> · <b className="text-amber-600 dark:text-amber-400">{`Unpaid ${fmtMoney(t.unpaid.toString())}`}</b></>}
              </span>
            );
          })()}
        </div>
      )}

      {shownPurchases.length === 0 ? (
        <Card><Empty
          message={listFiltered && basePurchases.length > 0 ? "ရှာထားတာ / စစ်ထားတာနဲ့ ကိုက်တဲ့ အဝယ် မရှိပါ" : supplierFilter ? "No purchases from this supplier yet" : allDates ? "No purchases yet" : "No purchases on this day"}
          actionLabel={listFiltered && basePurchases.length > 0 ? "Filter ရှင်းမည်" : hasPerm("purchase.create") ? "New purchase" : undefined}
          onAction={listFiltered && basePurchases.length > 0 ? () => { setListQuery(""); setPayFilter("all"); } : () => openNew(supplierFilter ?? undefined)}
        /></Card>
      ) : (
        <Paginated rows={shownPurchases} size={pageSize} resetKey={`${supplierFilterId}|${allDates ? "" : day}|${payFilter}|${listQuery}|${pageSize}`}>{(pageRows) => (<>
        {/* Phone: one card per purchase — supplier and total first, what is still owed in amber. */}
        <div className="space-y-2 sm:hidden">
          {pageRows.map((p) => (
            <div key={p.id} className={cn("rounded-xl border border-gray-200/80 bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none", p.status === "CANCELLED" && "opacity-50")}>
              <div className="flex items-start justify-between gap-2">
                <button type="button" className="min-h-9 min-w-0 text-left" onClick={() => setVoucherFor(p.id)}>
                  <span className="block truncate text-sm font-semibold">{p.supplierName ?? "ကုန်သွင်းသူ မရှိ"}</span>
                  <span className="block text-xs tabular-nums text-gray-500 dark:text-zinc-400">{p.txnNo} · {fmtDateTime(p.createdAt)}</span>
                </button>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-bold tabular-nums">{fmtMoney(p.total)}</span>
                  <span className="block text-xs tabular-nums text-gray-500 dark:text-zinc-400">ရှင်းပြီး {fmtMoney(p.paidAmount)}</span>
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-gray-600 dark:text-zinc-300">{itemNames(p).join(", ")}</p>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5">
                  {statusCell(p)}
                  {p.tradeIn && <span className="inline-block whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Trade-in</span>}
                </span>
                {rowActions(p)}
              </div>
            </div>
          ))}
        </div>
        <div className="hidden sm:block">
        <Table headers={["Txn", "Date", "Supplier", "Items", "Total", "Paid", "Status", ""]} rightAlign={[4, 5]}>
          {pageRows.map((p) => (
            <tr key={p.id} className={p.status === "CANCELLED" ? "opacity-50" : ""}>
              <td className="px-2.5 py-1.5 text-xs">
                <button type="button" className="whitespace-nowrap font-medium text-brand-600 dark:text-brand-300 hover:underline" onClick={() => setVoucherFor(p.id)}>{p.txnNo}</button>
                {p.tradeIn && <div className="mt-0.5"><span className="inline-block whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Trade-in</span></div>}
              </td>
              <td className="whitespace-nowrap px-2.5 py-1.5 text-xs">{fmtDateTime(p.createdAt)}</td>
              <td className="px-2.5 py-1.5">
                {p.supplierId && p.supplierName ? (
                  <button type="button" className="text-left text-brand-600 dark:text-brand-300 hover:underline" onClick={() => setSupplierFilterId(p.supplierId!)}>{p.supplierName}</button>
                ) : (p.supplierName ?? "—")}
              </td>
              <td className="max-w-md px-2.5 py-1.5 text-xs">
                {(() => {
                  const names = itemNames(p);
                  const open = openLines.has(p.id);
                  const shown = open ? names : names.slice(0, 2);
                  return (
                    <>
                      <span className={open ? "" : "line-clamp-2"}>{shown.join(", ")}</span>
                      {names.length > 2 && (
                        <button type="button" className="ml-1 min-h-9 px-1 font-medium text-brand-600 dark:text-brand-300 sm:min-h-0"
                          onClick={() => setOpenLines((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })}>
                          {open ? "less" : `+${names.length - 2} more`}
                        </button>
                      )}
                    </>
                  );
                })()}
              </td>
              <td className="px-2.5 py-1.5 text-right font-medium tabular-nums">{fmtMoney(p.total)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(p.paidAmount)}</td>
              <td className="px-2.5 py-1.5">{statusCell(p)}</td>
              <td className="px-2.5 py-1.5">{rowActions(p)}</td>
            </tr>
          ))}
        </Table>
        </div>
        </>)}</Paginated>
      )}
      </>)}

      <PurchaseVoucherDialog purchaseId={voucherFor} onClose={() => setVoucherFor(null)} />

      {phoneShop && (
        <NewTradeInModal
          open={showTradeIn}
          onClose={() => setShowTradeIn(false)}
          items={items}
          wallets={wallets}
          branchId={defaultBranchId}
          canMakeItems={canMakeItems}
          onSaved={(saved) => {
            setShowTradeIn(false);
            setTab("tradein");
            setTradeInKey((k) => k + 1);
            // Paid now: like any purchase, its cost may go into expense (Daily Sale Expense).
            if (BigInt(saved.paid) > 0n) {
              addPurchaseExpense({ id: saved.id, total: saved.paid, line: "SALE" }, true);
            }
            load();
          }}
        />
      )}

      <Modal open={showNew} onClose={() => { if (!askPurpose) setShowNew(false); }} title="New purchase" wide
        footer={<>
          <span className="mr-auto min-w-0">
            <span className="block text-[11px] leading-tight text-gray-500 dark:text-zinc-400">စုစုပေါင်း{unpaid > 0 ? ` · ကျန် ${unpaid.toLocaleString()}` : ""}</span>
            <span className="block text-base font-bold leading-tight tabular-nums">{total.toLocaleString()} MMK</span>
            {problem && <span className="block text-[11px] leading-tight text-amber-700 dark:text-amber-400">{problem}</span>}
          </span>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button onClick={confirmPurchase} disabled={busy || Boolean(problem)}>
            {busy ? "Saving…" : "Confirm purchase"}
          </Button>
        </>}>
        <div className="space-y-3">
          <div>
            <p className="mb-1.5 text-xs font-semibold text-gray-500 dark:text-zinc-400">၁။ ကုန်သွင်းသူ</p>
            <Select label="Supplier" value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })}>
              <option value="">No supplier</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            {hasPerm("customer.manage") && (
              <button type="button" onClick={() => setNewSupplier(true)} className="inline-flex min-h-9 items-center text-xs font-semibold text-brand-600 dark:text-brand-300 hover:underline sm:min-h-0">
                + New supplier
              </button>
            )}
          </div>

          {/* Type or scan to find an item; picking it puts it on the list straight away. */}
          <div>
          <p className="mb-1.5 text-xs font-semibold text-gray-500 dark:text-zinc-400">၂။ ပစ္စည်းများ{lines.length > 0 && <span className="ml-1.5 tabular-nums">({lines.length} မျိုး)</span>}</p>
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) { e.preventDefault(); addItem(matches[0]); } }}
              placeholder="Search or scan an item to add"
              className="min-h-9 w-full rounded-lg border border-gray-300 bg-white pl-9 pr-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400"
            />
            {query.trim() && (
              <div className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-lg [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:border-night-750 dark:bg-night-850">
                {matches.length === 0 && <div className="px-2.5 py-1.5 text-sm text-gray-500 dark:text-zinc-400">No items found</div>}
                {canMakeItems && (
                  <button
                    type="button"
                    onClick={() => setQuickItem(query.trim())}
                    className="flex min-h-9 w-full items-center gap-2 rounded-md border-b border-gray-100 px-2.5 py-1.5 text-left text-sm font-medium text-brand-600 dark:text-brand-300 hover:bg-brand-50 dark:border-night-750 dark:hover:bg-night-800"
                  >
                    <Plus size={14} /><span>{"New item"}</span><span className="min-w-0 truncate font-normal text-gray-500 dark:text-zinc-400">“{query.trim()}”</span>
                  </button>
                )}
                {matches.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => addItem(it)}
                    className="flex min-h-9 w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-brand-50 dark:hover:bg-night-800"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{it.name}</span>
                      <span className="ml-2 text-xs text-gray-400">{it.sku}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-xs text-gray-500 dark:text-zinc-400">{fmtMoney(it.costPrice)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          </div>

          {lines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 px-3 py-4 text-center text-sm text-gray-400 dark:border-night-700 dark:text-zinc-500">
              Items you add appear here
            </div>
          ) : (
            <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 dark:divide-night-750 dark:border-night-750">
              {lines.map((l, i) => {
                const it = itemById.get(l.itemId);
                return (
                  <div key={l.itemId} className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5">
                    <div className="min-w-0 flex-1 basis-40">
                      <div className="truncate text-sm font-medium">{it?.name ?? "—"}</div>
                      <div className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">{(l.quantity * num(l.unitPrice)).toLocaleString()} MMK</div>
                    </div>
                    {l.imeiText !== undefined ? (
                      <span className="rounded-lg bg-brand-50 px-2.5 py-2 text-sm font-medium tabular-nums text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{l.quantity} phone{l.quantity === 1 ? "" : "s"}</span>
                    ) : (
                    <div className="flex items-center rounded-lg border border-gray-300 dark:border-night-700">
                      <button type="button" className="grid min-h-9 min-w-9 place-items-center text-gray-500 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-zinc-100 disabled:opacity-30" disabled={l.quantity <= 1} onClick={() => setLine(i, { quantity: l.quantity - 1 })} aria-label="Less">
                        <Minus size={14} />
                      </button>
                      <input
                        value={l.quantity}
                        inputMode="numeric"
                        onChange={(e) => setLine(i, { quantity: Math.max(1, parseInt(e.target.value) || 1) })}
                        className="min-h-9 w-12 bg-transparent text-center text-sm tabular-nums outline-none"
                        aria-label="Qty"
                      />
                      <button type="button" className="grid min-h-9 min-w-9 place-items-center text-gray-500 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-zinc-100" onClick={() => setLine(i, { quantity: l.quantity + 1 })} aria-label="More">
                        <Plus size={14} />
                      </button>
                    </div>
                    )}
                    <span className="text-xs text-gray-400">×</span>
                    <input
                      value={l.unitPrice}
                      disabled={l.foc}
                      inputMode="decimal"
                      onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                      placeholder="Unit cost"
                      title="Unit cost"
                      className="min-h-9 w-24 rounded-lg border border-gray-300 bg-white px-2 py-1 text-right text-sm tabular-nums outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:bg-gray-100 sm:w-28 disabled:text-gray-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 dark:disabled:bg-night-900 dark:disabled:text-zinc-500"
                    />
                    {/* Free with the order: the stock comes in, nothing is paid for it. */}
                    <label className={cn("flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold", l.foc ? "border-green-500 bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-300" : "border-gray-300 text-gray-500 dark:text-zinc-400 dark:border-night-700")}>
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 cursor-pointer accent-brand-600"
                        checked={Boolean(l.foc)}
                        onChange={(e) => setLine(i, e.target.checked ? { foc: true, paidPrice: l.unitPrice, unitPrice: "0" } : { foc: false, unitPrice: l.paidPrice || l.unitPrice })}
                      />
                      FOC
                    </label>
                    {!phoneShop && (
                      <input
                        type="date"
                        value={l.expiresAt ?? ""}
                        onChange={(e) => setLine(i, { expiresAt: e.target.value })}
                        title="Expiry date (optional)"
                        aria-label="Expiry date"
                        className="min-h-9 min-w-36 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 sm:w-36 sm:flex-none"
                      />
                    )}
                    <button type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))} className="grid min-h-9 min-w-9 place-items-center text-gray-400 hover:text-red-500 dark:hover:text-red-400" aria-label="Remove">
                      <Trash2 size={15} />
                    </button>
                    {l.imeiText !== undefined && (
                      <textarea
                        value={l.imeiText}
                        onChange={(e) => setImeis(i, e.target.value)}
                        rows={Math.min(6, Math.max(2, l.quantity + 1))}
                        placeholder="Scan or type IMEIs, one per line"
                        className="w-full basis-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 font-mono text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-2.5 rounded-xl bg-gray-50 p-3 dark:bg-night-800/60">
            <p className="text-xs font-semibold text-gray-500 dark:text-zinc-400">၃။ ငွေပေးချေမှု</p>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-gray-500 dark:text-zinc-400">Subtotal</span>
              <span className="tabular-nums">{subtotal.toLocaleString()}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-gray-500 dark:text-zinc-400">Discount</span>
              <input
                value={form.discount}
                inputMode="decimal"
                placeholder="0"
                onChange={(e) => setForm({ ...form, discount: e.target.value })}
                className="min-h-9 w-28 rounded-lg border border-gray-300 bg-white px-2 py-1 text-right text-sm tabular-nums outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400"
              />
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-gray-200 pt-2 dark:border-night-700">
              <span className="font-semibold">Total</span>
              <span className="text-base font-bold tabular-nums">{total.toLocaleString()} MMK</span>
            </div>

            {/* A chosen supplier decides by its type, so nothing is asked. With no
                supplier: a mini mart is not asked, a phone shop is asked on the next
                step, other shops keep the choice here. */}
            {suppliers.find((x) => x.id === form.supplierId)?.supplierType ? (
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                အဝယ် အမျိုးအစား: {suppliers.find((x) => x.id === form.supplierId)?.supplierType === "SERVICE" ? "ဝန်ဆောင်မှု (Service)" : "ရောင်းရန် ပစ္စည်း (Sale)"}
              </p>
            ) : purposeAsk === "inline" && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-gray-600 dark:text-zinc-300">Bought for</p>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 text-sm dark:bg-night-800">
                {([["SALE", "Sale"], ["SERVICE", "Service"]] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setForLine(v)}
                    className={cn("min-h-9 whitespace-nowrap rounded-md px-2 py-1 font-semibold transition", forLine === v ? "bg-brand-600 text-white shadow-sm" : "text-gray-600 hover:text-gray-900 dark:text-zinc-400 dark:hover:text-zinc-100")}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            )}

            {/* Paid or on credit: the first thing asked about the money. */}
            <div className="space-y-1">
              <p className="text-xs font-medium text-gray-600 dark:text-zinc-300">Payment</p>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1 text-sm dark:bg-night-800">
                {([["full", "Paid", "bg-brand-600 text-white"], ["part", "Part paid", "bg-brand-600 text-white"], ["none", "Credit", "bg-amber-600 text-white"]] as const).map(([mode, label, on]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPayMode(mode)}
                    className={cn("min-h-9 whitespace-nowrap rounded-md px-2 py-1 font-semibold transition", payMode === mode ? `${on} shadow-sm` : "text-gray-600 hover:text-gray-900 dark:text-zinc-400 dark:hover:text-zinc-100")}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {payMode === "part" && (
                <Input label="Paid now" value={form.partPaid} inputMode="decimal" placeholder="0" onChange={(e) => setForm({ ...form, partPaid: e.target.value })} />
              )}
              {paid > 0 && (
                <Select label="Pay from wallet" value={walletId} onChange={(e) => setForm({ ...form, walletId: e.target.value })}>
                  <option value="">Select…</option>
                  {mmkWallets.map((w) => (
                    <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>
                  ))}
                </Select>
              )}
              {unpaid > 0 && (
                <Input label="Due date (unpaid part)" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
              )}
            </div>
            {unpaid > 0 && (
              <div className="flex items-center justify-between gap-3 text-sm text-amber-700 dark:text-amber-400">
                <span>Owed to supplier</span>
                <span className="font-semibold tabular-nums">{unpaid.toLocaleString()} MMK</span>
              </div>
            )}
          </div>

        </div>
      </Modal>

      <Modal open={askPurpose} onClose={() => { void create("SALE"); }} title="Bought for"
        footer={<Button variant="secondary" onClick={() => setAskPurpose(false)}>Back</Button>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">Closing this records it as Daily Sale Expense.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={() => void create("SALE")} className="min-h-11 rounded-xl bg-brand-600 px-3 py-2.5 text-left text-white transition hover:bg-brand-700 active:scale-[0.99]">
              <span className="block text-sm font-semibold">Sale</span>
              <span className="block text-xs text-brand-100">Daily Sale Expense</span>
            </button>
            <button type="button" onClick={() => void create("SERVICE")} className="min-h-11 rounded-xl border border-gray-300 px-3 py-2.5 text-left transition hover:bg-gray-50 active:scale-[0.99] dark:border-night-700 dark:hover:bg-night-800">
              <span className="block text-sm font-semibold">Service</span>
              <span className="block text-xs text-gray-500 dark:text-zinc-400">Daily Service Expense</span>
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!cancelTarget} onClose={() => setCancelTarget(null)} title={`Cancel ${cancelTarget?.txnNo}`}
        footer={<>
          <Button variant="secondary" onClick={() => setCancelTarget(null)}>Close</Button>
          <Button variant="danger" onClick={cancel} disabled={busy || reason.trim().length < 3}>Cancel purchase</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">Stock and wallet payment are reversed. Logged in the audit trail.</p>
          <Input label="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </Modal>

      <Modal open={!!voidExpense} onClose={() => setVoidExpense(null)} title="Void expense"
        footer={<>
          <Button variant="secondary" onClick={() => setVoidExpense(null)}>Close</Button>
          <Button variant="danger" onClick={confirmVoidExpense} disabled={busy || voidReason.trim().length < 3}>Void expense</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm font-medium">{voidExpense?.txnNo}</p>
          <p className="text-sm text-gray-600 dark:text-zinc-300">Only the expense record is taken out. The purchase, its stock and the wallet stay as they are. Logged in the audit trail.</p>
          <Input label="Reason (required)" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
        </div>
      </Modal>

      {/* Last, so it opens over the purchase form when added from there. */}
      {quickItem !== null && (
        <QuickItemModal
          name={quickItem}
          onClose={() => setQuickItem(null)}
          onMade={(made) => {
            setQuickItem(null);
            const it = { id: made.id, name: made.name, sku: made.sku, costPrice: made.costPrice, trackSerial: made.trackSerial, trackStock: made.trackStock };
            setItems((prev) => [it, ...prev]);
            addItem(it);
          }}
        />
      )}
      <NewSupplierModal
        open={newSupplier}
        onClose={() => setNewSupplier(false)}
        onCreated={(sup) => {
          setNewSupplier(false);
          setSuppliers((list) => [...list, sup].sort((a, b) => a.name.localeCompare(b.name)));
          // Added from the purchase form: that purchase is from them.
          if (showNew) setForm((f) => ({ ...f, supplierId: sup.id }));
        }}
      />
    </div>
  );
}
