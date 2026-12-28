"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus, ArrowLeftRight, SlidersHorizontal, Scale, Pencil, Trash2, MoreHorizontal, History, ArrowUpDown } from "lucide-react";
import { api } from "@/lib/client";
import { useAttemptRef } from "@/lib/useAttemptRef";
import { fmtMoney } from "@/lib/format";
import { minorToDecimalString, toMinor } from "@/lib/money";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { WalletDay } from "@/components/WalletDay";
import { PageHeader } from "@/components/PageHeader";
import { BrandChip } from "@/components/BrandChip";
import { LogoPicker, ColorPicker } from "@/components/LogoPicker";
import { walletSubtitle } from "@/lib/walletLabel";

interface Wallet {
  id: string; name: string; code: string; type: string; currency: string;
  currentBalance: string; minBalance: string; active: boolean; branchId?: string;
  description?: string | null; logoUrl?: string | null; color?: string | null;
}

/** Minor units back into something editable in a text field. */
function fmtInput(minor: string | number | bigint) {
  return minorToDecimalString(BigInt(minor));
}

const TYPE_LABELS: Record<string, string> = {
  CASH: "Cash", BANK: "Bank", MOBILE: "Mobile money", AGENT: "Agent", CUSTOMER: "Customer", EXPENSE: "Expense", CLEARING: "Clearing", CUSTOM: "Other",
};

/** A wallet's less used actions behind one button, so each row stays quiet.
 *
 *  The list is fixed to the screen, not placed inside the row: inside the table's sideways
 *  scroll box it made the table grow a scroll bar and jump, and was cut off at the bottom.
 *  Near the bottom of the screen it opens upwards. */
const MENU_WIDTH = 176;
function RowMenu({ items }: { items: { label: string; icon: ReactNode; danger?: boolean; onClick: () => void }[] }) {
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [at]);

  if (items.length === 0) return null;
  function toggle() {
    if (at || !anchor.current) { setAt(null); return; }
    const r = anchor.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const height = items.length * 40 + 8;
    setAt(r.bottom + 4 + height > window.innerHeight - 8 ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 });
  }
  return (
    <div ref={anchor} className="inline-block" onClick={(e) => e.stopPropagation()}>
      <Button size="sm" variant="ghost" className="min-h-9 min-w-9 px-1.5" aria-label="More" title="More" aria-expanded={Boolean(at)} onClick={toggle}><MoreHorizontal size={16} /></Button>
      {at && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAt(null)} />
          <div
            role="menu"
            style={{ left: at.left, top: at.top, bottom: at.bottom, width: MENU_WIDTH }}
            className={`fixed z-50 overflow-hidden rounded-xl border border-gray-200 bg-white p-1 text-left shadow-lg animate-menu-in dark:border-night-750 dark:bg-night-850 ${at.bottom !== undefined ? "origin-bottom-right" : "origin-top-right"}`}
          >
            {items.map((it) => (
              <button key={it.label} type="button" role="menuitem" onClick={() => { setAt(null); it.onClick(); }}
                className={`flex min-h-9 w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm hover:bg-gray-50 dark:hover:bg-night-800 ${it.danger ? "text-red-600 dark:text-red-400" : ""}`}>
                {it.icon}{it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const emptyWalletForm = (branchId: string, currency = "MMK") => ({
  name: "", code: "", type: "CASH", currency,
  branchId, openingBalance: "0", minBalance: "0", logoUrl: null as string | null, color: null as string | null,
});

function walletCode(name: string) {
  return name
    .trim()
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/** Small heading that groups a long form into scannable parts on a phone. */
function FormSection({ title }: { title: string }) {
  return <div className="pt-1 text-xs font-semibold text-gray-500 dark:text-zinc-400">{title}</div>;
}

/** Negative, or under the alert level the owner set: say so in words, not colour alone. */
function balanceWarning(w: Wallet): string | null {
  if (BigInt(w.currentBalance) < 0n) return "လက်ကျန် အနှုတ်";
  if (BigInt(w.currentBalance) < BigInt(w.minBalance)) return "လက်ကျန်နည်း";
  return null;
}

export default function WalletsPage() {
  const [wallets, setWallets] = useState<Wallet[] | null>(null);
  const [showNew, setShowNew] = useNewModal();
  const [showTransfer, setShowTransfer] = useState(false);
  const [showAdjust, setShowAdjust] = useState<Wallet | null>(null);
  const [showReconcile, setShowReconcile] = useState<Wallet | null>(null);
  const [showEdit, setShowEdit] = useState<Wallet | null>(null);
  const [showDelete, setShowDelete] = useState<Wallet | null>(null);
  const [busy, setBusy] = useState(false);
  const transferAttempt = useAttemptRef();
  const adjustAttempt = useAttemptRef();
  const [query, setQuery] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const { push } = useToast();
  const { hasPerm, branches, defaultBranchId } = useAuth();
  const cur = useCurrency();
  const router = useRouter();

  const [form, setForm] = useState(() => emptyWalletForm(""));
  const [transfer, setTransfer] = useState({ sourceWalletId: "", destWalletId: "", amount: "", rate: "", fee: "0", notes: "" });
  const [adjust, setAdjust] = useState({ direction: "DEBIT", amount: "", reason: "" });
  const [reconcile, setReconcile] = useState({ countedBalance: "", notes: "", correct: false });
  const [recHistory, setRecHistory] = useState<{ id: string; date: string; countedBalance: string; difference: string }[] | null>(null);
  const [edit, setEdit] = useState({ name: "", code: "", type: "CASH", minBalance: "0", description: "", active: true, logoUrl: null as string | null, color: null as string | null });

  const load = useCallback(() => {
    api<Wallet[]>("/api/v1/wallets").then(setWallets).catch((e) => push(e.message, "error"));
  }, [push]);
  useEffect(load, [load]);

  // Earlier counts of the wallet being reconciled.
  useEffect(() => {
    if (!showReconcile) return;
    let live = true;
    api<{ items: { id: string; date: string; countedBalance: string; difference: string }[] }>(`/api/v1/reconciliations?walletId=${showReconcile.id}&pageSize=5`)
      .then((d) => { if (live) setRecHistory(d.items); }).catch(() => { if (live) setRecHistory([]); });
    return () => { live = false; setRecHistory(null); };
  }, [showReconcile]);

  async function run(fn: () => Promise<unknown>, done: () => void, msg: string) {
    setBusy(true);
    try {
      await fn();
      push(msg);
      done();
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!wallets) return <Spinner />;

  const source = wallets.find((w) => w.id === transfer.sourceWalletId);
  const dest = wallets.find((w) => w.id === transfer.destWalletId);
  const crossCurrency = source && dest && source.currency !== dest.currency;

  // Display-only sums of the balances already on screen, one line per currency.
  const totals = new Map<string, bigint>();
  for (const w of wallets) totals.set(w.currency, (totals.get(w.currency) ?? 0n) + BigInt(w.currentBalance));
  const currencies = [...totals.keys()];
  const lowCount = wallets.filter((w) => balanceWarning(w)).length;
  const branchName = (w: Wallet) => (branches.length > 1 ? branches.find((b) => b.id === w.branchId)?.name : undefined);
  const q = query.trim().toLowerCase();
  const visible = wallets.filter((w) =>
    (!currencyFilter || w.currency === currencyFilter) &&
    (!lowOnly || balanceWarning(w)) &&
    (!q || [w.name, w.code, TYPE_LABELS[w.type] ?? w.type, w.currency, branchName(w) ?? ""].some((s) => s.toLowerCase().includes(q))));
  const filtering = Boolean(q || currencyFilter || lowOnly);

  const openAdjust = (w: Wallet) => { setAdjust({ direction: "DEBIT", amount: "", reason: "" }); setShowAdjust(w); };
  const openReconcile = (w: Wallet) => { setReconcile({ countedBalance: "", notes: "", correct: false }); setShowReconcile(w); };
  const openEdit = (w: Wallet) => { setEdit({ name: w.name, code: w.code, type: w.type, minBalance: fmtInput(w.minBalance), description: w.description ?? "", active: w.active, logoUrl: w.logoUrl ?? null, color: w.color ?? null }); setShowEdit(w); };
  const openTransferFrom = (w: Wallet) => { setTransfer((t) => ({ ...t, sourceWalletId: w.id, destWalletId: t.destWalletId === w.id ? "" : t.destWalletId })); setShowTransfer(true); };
  const openNew = () => { setForm(emptyWalletForm(defaultBranchId || branches[0]?.id || "", cur)); setShowNew(true); };
  // The less-used actions stay behind one button; transfer/adjust/history sit on the row.
  const menuItems = (w: Wallet) => [
    ...(hasPerm("wallet.reconcile") ? [{ label: "Reconcile", icon: <Scale size={14} />, onClick: () => openReconcile(w) }] : []),
    ...(hasPerm("wallet.create") ? [
      { label: "Edit", icon: <Pencil size={14} />, onClick: () => openEdit(w) },
      { label: "Delete", icon: <Trash2 size={14} />, danger: true, onClick: () => setShowDelete(w) },
    ] : []),
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      <PageHeader
        title={<>Wallets</>}
        lead={wallets.length > 0 ? (
          <div className="min-w-0 flex-1 basis-full sm:w-56 sm:flex-none sm:basis-auto">
            <Input type="search" aria-label="Search" placeholder="ငွေစာရင်း အမည်၊ code ရှာရန်" value={query} onChange={(e) => setQuery(e.target.value)}
              className="min-h-9! px-2.5 py-1 text-[13px] sm:min-h-8! [&::-webkit-search-cancel-button]:hidden" />
          </div>
        ) : undefined}
      >
        {hasPerm("wallet.transfer") && wallets.length > 1 && (
          <Button variant="secondary" className="min-h-9 px-2.5 py-1 text-xs sm:min-h-8" onClick={() => setShowTransfer(true)}>
            <ArrowLeftRight size={15} className="mr-1 inline" />Transfer
          </Button>
        )}
        {hasPerm("wallet.create") && (
          <Button className="min-h-9 px-2.5 py-1 text-xs sm:min-h-8" onClick={openNew}>
            <Plus size={15} className="mr-1 inline" />New wallet
          </Button>
        )}
      </PageHeader>

      {wallets.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-zinc-300">
          <span>ငွေစာရင်း <b className="text-gray-900 dark:text-zinc-100">{wallets.length}</b> ခု</span>
          {currencies.map((c) => (
            <span key={c}>စုစုပေါင်း {c} <b className={`tabular-nums ${(totals.get(c) ?? 0n) < 0n ? "text-red-600 dark:text-red-400" : "text-gray-900 dark:text-zinc-100"}`}>{fmtMoney((totals.get(c) ?? 0n).toString())}</b></span>
          ))}
          {lowCount > 0 && <span className="font-medium text-red-600 dark:text-red-400">လက်ကျန်နည်း {lowCount} ခု</span>}
          {(currencies.length > 1 || lowCount > 0) && (
            <span className="ml-auto flex flex-wrap items-center gap-1">
              {currencies.length > 1 && ["", ...currencies].map((c) => (
                <Button key={c || "all"} size="sm" variant={currencyFilter === c ? "primary" : "secondary"}
                  className="min-h-9 px-2 py-1 text-[12px] sm:min-h-8" onClick={() => setCurrencyFilter(c)}>{c || "အားလုံး"}</Button>
              ))}
              {lowCount > 0 && (
                <Button size="sm" variant={lowOnly ? "danger" : "secondary"}
                  className="min-h-9 px-2 py-1 text-[12px] sm:min-h-8" onClick={() => setLowOnly(!lowOnly)}>လက်ကျန်နည်းသာ</Button>
              )}
            </span>
          )}
        </div>
      )}

      {wallets.length === 0 ? (
        <Card><Empty message="ငွေစာရင်း မရှိသေးပါ။ ပထမဆုံး ငွေစာရင်း ထည့်ပြီး စတင်ပါ။"
          actionLabel={hasPerm("wallet.create") ? "New wallet" : undefined}
          onAction={hasPerm("wallet.create") ? openNew : undefined} /></Card>
      ) : visible.length === 0 ? (
        <Card><Empty message="ရှာထားတာနဲ့ ကိုက်ညီတဲ့ ငွေစာရင်း မတွေ့ပါ။" actionLabel="ရှာထားတာ ဖျက်မည်"
          onAction={() => { setQuery(""); setCurrencyFilter(""); setLowOnly(false); }} /></Card>
      ) : (
        <>
          {/* Phone: one card per wallet, quick actions on the card itself. */}
          <div className="space-y-2 sm:hidden">
            {visible.map((w) => {
              const warn = balanceWarning(w);
              return (
                <div key={w.id} className={`rounded-xl border border-gray-200/80 bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none ${w.active ? "" : "opacity-60"}`}>
                  <div className="flex items-start gap-2">
                    <button type="button" className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left" onClick={() => router.push(`/wallets/${w.id}`)}>
                      <BrandChip name={w.name} logo={w.logoUrl} color={w.color} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-brand-700 dark:text-brand-300">{w.name}</span>
                        <span className="block truncate text-xs text-gray-500 dark:text-zinc-400">
                          {walletSubtitle({ code: w.code, type: w.type, currency: w.currency, typeLabel: TYPE_LABELS[w.type] ?? w.type })}
                          {branchName(w) ? ` · ${branchName(w)}` : ""}{w.active ? "" : " · Inactive"}
                        </span>
                      </span>
                    </button>
                    <div className="shrink-0 text-right">
                      <div className={`whitespace-nowrap text-base font-bold tabular-nums ${warn ? "text-red-600 dark:text-red-400" : ""}`}>{fmtMoney(w.currentBalance)}</div>
                      <div className="text-[11px] text-gray-500 dark:text-zinc-400">{warn ?? w.currency}</div>
                    </div>
                    <RowMenu items={menuItems(w)} />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" className="min-h-9 flex-1 px-2 py-1 text-xs" onClick={() => router.push(`/wallets/${w.id}`)}>
                      <History size={14} className="mr-1 inline" />History
                    </Button>
                    {hasPerm("wallet.transfer") && wallets.length > 1 && (
                      <Button size="sm" variant="secondary" className="min-h-9 flex-1 px-2 py-1 text-xs" onClick={() => openTransferFrom(w)}>
                        <ArrowLeftRight size={14} className="mr-1 inline" />Transfer
                      </Button>
                    )}
                    {hasPerm("wallet.adjust") && (
                      <Button size="sm" variant="secondary" className="min-h-9 flex-1 px-2 py-1 text-xs" onClick={() => openAdjust(w)}>
                        <SlidersHorizontal size={14} className="mr-1 inline" />Adjust
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Wider screens: the table, with the same quick actions on each row. */}
          <div className="hidden sm:block">
            <Table headers={["Wallet", "Balance", ""]} rightAlign={[1]}>
              {visible.map((w) => {
                const warn = balanceWarning(w);
                return (
                  <tr key={w.id} className={`cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-night-800/50 ${w.active ? "" : "opacity-60"}`} onClick={() => router.push(`/wallets/${w.id}`)}>
                    <td className="px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <BrandChip name={w.name} logo={w.logoUrl} color={w.color} />
                        <div className="min-w-0">
                          <div className="font-medium text-brand-600 dark:text-brand-300">{w.name}{w.active ? "" : <span className="ml-1.5 text-xs font-normal text-gray-500 dark:text-zinc-400">Inactive</span>}</div>
                          <div className="text-xs text-gray-500 dark:text-zinc-400">
                            {walletSubtitle({ code: w.code, type: w.type, currency: w.currency, typeLabel: TYPE_LABELS[w.type] ?? w.type })}
                            {branchName(w) ? ` · ${branchName(w)}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-2.5 py-1.5 text-right">
                      <div className={`font-semibold tabular-nums ${warn ? "text-red-600 dark:text-red-400" : ""}`}>{fmtMoney(w.currentBalance)} <span className="text-xs font-normal text-gray-500 dark:text-zinc-400">{w.currency}</span></div>
                      {warn && <div className="text-[11px] font-medium text-red-600 dark:text-red-400">{warn}</div>}
                    </td>
                    <td className="w-px whitespace-nowrap px-1 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                      {hasPerm("wallet.transfer") && wallets.length > 1 && (
                        <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs" onClick={() => openTransferFrom(w)}>
                          <ArrowLeftRight size={14} className="mr-1 inline" />Transfer
                        </Button>
                      )}
                      {hasPerm("wallet.adjust") && (
                        <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs" onClick={() => openAdjust(w)}>
                          <SlidersHorizontal size={14} className="mr-1 inline" />Adjust
                        </Button>
                      )}
                      <RowMenu items={menuItems(w)} />
                    </td>
                  </tr>
                );
              })}
            </Table>
          </div>
          {filtering && <p className="text-xs text-gray-500 dark:text-zinc-400">{visible.length} / {wallets.length} ခု ပြထားပါတယ်</p>}
        </>
      )}

      {/* The day: money in and out, transfers, withdrawals, every movement. */}
      <WalletDay refreshKey={wallets} />

      {/* New wallet */}
      <Modal open={showNew} onClose={() => setShowNew(false)} title="New wallet" footer={<>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button
            disabled={busy || !form.name || !form.code}
            onClick={() => run(
              () => api("/api/v1/wallets", { method: "POST", body: form }),
              () => { setShowNew(false); setForm(emptyWalletForm(defaultBranchId || branches[0]?.id || "", cur)); },
              "Wallet created"
            )}
          >Create</Button>
        </>}>
        <div className="space-y-3">
          <FormSection title="အခြေခံအချက်အလက်" />
          <Input
            label="Name"
            value={form.name}
            onChange={(e) => {
              const name = e.target.value;
              setForm((current) => ({
                ...current,
                name,
                code: current.code === walletCode(current.name) || !current.code ? walletCode(name) : current.code,
              }));
            }}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="MMK-CASH-2" />
            <Select label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {/* Written-out values: an option with none submits its own text, which this
                  app translates, so in Myanmar the wallet type posted was a Burmese word. */}
              {["CASH", "BANK", "MOBILE", "AGENT", "CUSTOMER", "EXPENSE", "CLEARING", "CUSTOM"].map((t) => <option key={t} value={t}>{TYPE_LABELS[t] ?? t}</option>)}
            </Select>
          </div>
          <LogoPicker name={form.name} value={form.logoUrl} onChange={(logoUrl) => setForm({ ...form, logoUrl })} />
          {!form.logoUrl && <ColorPicker value={form.color} onChange={(color) => setForm({ ...form, color })} />}
          <FormSection title="ငွေကြေးနှင့် ဆိုင်ခွဲ" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              <option value="MMK">MMK</option><option value="USD">USD</option><option value="THB">THB</option>
            </Select>
            <Select label="Branch" value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </div>
          <FormSection title="လက်ကျန်" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Opening balance" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} inputMode="decimal" />
            <Input label="Minimum balance alert" value={form.minBalance} onChange={(e) => setForm({ ...form, minBalance: e.target.value })} inputMode="decimal" />
          </div>
        </div>
      </Modal>

      {/* Transfer */}
      <Modal open={showTransfer} onClose={() => setShowTransfer(false)} title="Wallet transfer" footer={<>
          <Button variant="secondary" onClick={() => setShowTransfer(false)}>Cancel</Button>
          <Button
            disabled={busy || !transfer.sourceWalletId || !transfer.destWalletId || !transfer.amount || (!!crossCurrency && !transfer.rate)}
            onClick={() => run(
              () => api("/api/v1/wallet-transfers", { method: "POST", body: { ...transfer, rate: crossCurrency ? transfer.rate : undefined, clientRef: transferAttempt.clientRef() } }),
              () => { transferAttempt.reset(); setShowTransfer(false); setTransfer({ sourceWalletId: "", destWalletId: "", amount: "", rate: "", fee: "0", notes: "" }); },
              "Transfer completed"
            )}
          >{busy ? "Transferring…" : "Confirm transfer"}</Button>
        </>}>
        <div className="space-y-3">
          <Select label="From wallet" value={transfer.sourceWalletId} onChange={(e) => setTransfer({ ...transfer, sourceWalletId: e.target.value })}>
            <option value="">Select…</option>
            {wallets.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)} {w.currency})</option>)}
          </Select>
          <div className="flex justify-center">
            <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs" disabled={!transfer.sourceWalletId && !transfer.destWalletId}
              onClick={() => setTransfer({ ...transfer, sourceWalletId: transfer.destWalletId, destWalletId: transfer.sourceWalletId })}>
              <ArrowUpDown size={14} className="mr-1 inline" />အပြန်အလှန် ပြောင်းမည်
            </Button>
          </div>
          <Select label="To wallet" value={transfer.destWalletId} onChange={(e) => setTransfer({ ...transfer, destWalletId: e.target.value })}>
            <option value="">Select…</option>
            {wallets.filter((w) => w.id !== transfer.sourceWalletId).map((w) => <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)} {w.currency})</option>)}
          </Select>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label={`Amount${source ? ` (${source.currency})` : ""}`} value={transfer.amount} onChange={(e) => setTransfer({ ...transfer, amount: e.target.value })} inputMode="decimal" />
            <Input label="Fee" value={transfer.fee} onChange={(e) => setTransfer({ ...transfer, fee: e.target.value })} inputMode="decimal" />
          </div>
          {crossCurrency && (
            <Input
              label={`Exchange rate (${dest!.currency} per 1 ${source!.currency})`}
              value={transfer.rate}
              onChange={(e) => setTransfer({ ...transfer, rate: e.target.value })}
              inputMode="decimal"
            />
          )}
          <Input label="Notes" value={transfer.notes} onChange={(e) => setTransfer({ ...transfer, notes: e.target.value })} />
        </div>
      </Modal>

      {/* Adjust */}
      <Modal open={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Adjust ${showAdjust?.name}`} footer={<>
          <Button variant="secondary" onClick={() => setShowAdjust(null)}>Cancel</Button>
          <Button
            variant="danger"
            disabled={busy || !adjust.amount || adjust.reason.trim().length < 3}
            onClick={() => run(
              () => api(`/api/v1/wallets/${showAdjust!.id}/adjust`, { method: "POST", body: { ...adjust, clientRef: adjustAttempt.clientRef() } }),
              () => { adjustAttempt.reset(); setShowAdjust(null); },
              "Balance adjusted"
            )}
          >Adjust balance</Button>
        </>}>
        <div className="space-y-3">
          {showAdjust && <p className="text-sm">လက်ရှိလက်ကျန်: <b className="tabular-nums">{fmtMoney(showAdjust.currentBalance)} {showAdjust.currency}</b></p>}
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Direction">
            <Button variant={adjust.direction === "DEBIT" ? "primary" : "secondary"} className="min-h-9 px-2 py-1 text-xs"
              onClick={() => setAdjust({ ...adjust, direction: "DEBIT" })}>ငွေထည့်မည်</Button>
            <Button variant={adjust.direction === "CREDIT" ? "danger" : "secondary"} className="min-h-9 px-2 py-1 text-xs"
              onClick={() => setAdjust({ ...adjust, direction: "CREDIT" })}>ငွေထုတ်မည်</Button>
          </div>
          <Input label="Amount" value={adjust.amount} onChange={(e) => setAdjust({ ...adjust, amount: e.target.value })} inputMode="decimal" />
          {showAdjust && adjust.amount.trim() !== "" && (() => {
            let next: bigint;
            try { next = BigInt(showAdjust.currentBalance) + (adjust.direction === "DEBIT" ? toMinor(adjust.amount) : -toMinor(adjust.amount)); } catch { return null; }
            return <p className="text-sm text-gray-600 dark:text-zinc-300">ပြင်ပြီးလက်ကျန်: <b className={`tabular-nums ${next < 0n ? "text-red-600 dark:text-red-400" : ""}`}>{fmtMoney(next.toString())} {showAdjust.currency}</b></p>;
          })()}
          <Input label="Reason (required)" value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} />
        </div>
      </Modal>

      {/* Reconcile */}
      <Modal open={!!showReconcile} onClose={() => setShowReconcile(null)} title={`Reconcile ${showReconcile?.name}`} footer={<>
          <Button variant="secondary" onClick={() => setShowReconcile(null)}>Cancel</Button>
          <Button
            disabled={busy || !reconcile.countedBalance}
            onClick={() => run(
              () => api("/api/v1/reconciliations", { method: "POST", body: { walletId: showReconcile!.id, ...reconcile, correct: reconcile.correct || undefined } }),
              () => setShowReconcile(null),
              reconcile.correct ? "Balance corrected" : "Reconciliation saved"
            )}
          >Save reconciliation</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm">System balance: <b className="tabular-nums">{showReconcile && fmtMoney(showReconcile.currentBalance)} {showReconcile?.currency}</b></p>
          <Input label="Actual counted balance" value={reconcile.countedBalance} onChange={(e) => setReconcile({ ...reconcile, countedBalance: e.target.value })} inputMode="decimal" />
          {showReconcile && reconcile.countedBalance.trim() !== "" && (() => {
            let diff: bigint;
            try { diff = toMinor(reconcile.countedBalance) - BigInt(showReconcile.currentBalance); } catch { return null; }
            return (
              <div className={`rounded-lg px-2.5 py-1.5 text-sm ${diff === 0n ? "bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-300" : "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-300"}`}>
                {diff === 0n ? "Matches: the counted amount equals the system balance." : (
                  <>Difference: <b className="tabular-nums">{diff > 0n ? "+" : ""}{fmtMoney(diff.toString())} {showReconcile.currency}</b> {diff > 0n ? "(more than the system shows)" : "(less than the system shows)"}</>
                )}
                {diff !== 0n && hasPerm("wallet.adjust") && (
                  <label className="mt-2 flex min-h-9 cursor-pointer items-center gap-2 text-xs">
                    <input type="checkbox" className="size-5 shrink-0 cursor-pointer accent-brand-600" checked={reconcile.correct} onChange={(e) => setReconcile({ ...reconcile, correct: e.target.checked })} />
                    <span>Also correct the system balance to the counted amount (adds an adjustment entry)</span>
                  </label>
                )}
              </div>
            );
          })()}
          <Input label="Notes" value={reconcile.notes} onChange={(e) => setReconcile({ ...reconcile, notes: e.target.value })} />
          {recHistory && recHistory.length > 0 && (
            <div className="border-t border-gray-100 pt-2 dark:border-night-750">
              <div className="mb-1 text-xs font-semibold text-gray-500 dark:text-zinc-400">Earlier counts</div>
              <ul className="space-y-1 text-xs">
                {recHistory.map((r) => (
                  <li key={r.id} className="flex justify-between gap-2 tabular-nums">
                    <span>{r.date}</span>
                    <span>{fmtMoney(r.countedBalance)}</span>
                    <span className={BigInt(r.difference) === 0n ? "text-brand-600 dark:text-brand-300" : "text-amber-600 dark:text-amber-400"}>{BigInt(r.difference) > 0n ? "+" : ""}{fmtMoney(r.difference)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>

      {/* Edit */}
      <Modal open={!!showEdit} onClose={() => setShowEdit(null)} title={`Edit ${showEdit?.name}`} footer={<>
          <Button variant="secondary" onClick={() => setShowEdit(null)}>Cancel</Button>
          <Button
            disabled={busy || !edit.name.trim() || !edit.code.trim()}
            onClick={() => run(
              () => api(`/api/v1/wallets/${showEdit!.id}`, { method: "PATCH", body: edit }),
              () => setShowEdit(null),
              "Wallet updated"
            )}
          >Save changes</Button>
        </>}>
        <div className="space-y-3">
          <FormSection title="အခြေခံအချက်အလက်" />
          <Input label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          <LogoPicker name={edit.name} value={edit.logoUrl} onChange={(logoUrl) => setEdit({ ...edit, logoUrl })} />
          {!edit.logoUrl && <ColorPicker value={edit.color} onChange={(color) => setEdit({ ...edit, color })} />}
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Code" value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            <Select label="Type" value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
              {["CASH", "BANK", "MOBILE", "AGENT", "CUSTOMER", "EXPENSE", "CLEARING", "CUSTOM"].map((t) => (
                <option key={t} value={t}>{TYPE_LABELS[t] ?? t}</option>
              ))}
            </Select>
          </div>
          <FormSection title="လက်ကျန်နှင့် အခြေအနေ" />
          <Input label="Minimum balance" value={edit.minBalance} onChange={(e) => setEdit({ ...edit, minBalance: e.target.value })} inputMode="decimal" />
          <Input label="Description" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-5 shrink-0 cursor-pointer accent-brand-600" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
            Active
          </label>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            Balance and currency are not editable here — the balance comes from the ledger, so use
            Adjust to change it and keep the history in step.
          </p>
        </div>
      </Modal>

      {/* Delete */}
      <Modal open={!!showDelete} onClose={() => setShowDelete(null)} title={`Delete ${showDelete?.name}`} footer={<>
          <Button variant="secondary" onClick={() => setShowDelete(null)}>Cancel</Button>
          <Button
            variant="danger"
            disabled={busy || !showDelete || BigInt(showDelete.currentBalance) !== 0n}
            onClick={() => run(
              () => api(`/api/v1/wallets/${showDelete!.id}`, { method: "DELETE" }),
              () => setShowDelete(null),
              "Wallet deleted"
            )}
          >Delete wallet</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">
            This wallet is removed from the app. Its past entries stay in the ledger and in any
            record that used it, so your history keeps adding up.
          </p>
          {showDelete && BigInt(showDelete.currentBalance) !== 0n ? (
            <p className="text-sm font-medium text-red-600 dark:text-red-400">
              {`This wallet still holds ${fmtMoney(showDelete.currentBalance)} ${showDelete.currency}. Transfer or adjust it to zero first, so the money is not simply hidden.`}
            </p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
