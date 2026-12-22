"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, use } from "react";
import { api } from "@/lib/client";
import { canCancelEntry } from "@/lib/backdate";
import { fmtMoney, fmtDateTime } from "@/lib/format";
import { Button, Card, Input, Modal, Spinner, Table, Empty, useToast } from "@/components/ui";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";

interface Entry {
  id: string; direction: string; amount: string; balanceAfter: string;
  refType: string; refId?: string; description?: string; createdAt: string; reversed: boolean;
}
interface Data {
  wallet: { id: string; name: string; code: string; currency: string; currentBalance: string };
  entries: Entry[];
  total: number;
  page: number;
  pageSize: number;
}

// Maps a ledger entry's refType to the endpoint/permission that can void the
// underlying record. TRANSFER_IN/OUT and EXCHANGE_IN/OUT are two-sided — the
// endpoint reverses both legs even though only one shows on this wallet.
const VOID_ACTIONS: Record<string, { endpoint: (id: string) => string; permission: string; verb: string }> = {
  TRANSFER_OUT: { endpoint: (id) => `/api/v1/wallet-transfers/${id}/reverse`, permission: "wallet.reverse", verb: "reverse" },
  TRANSFER_IN: { endpoint: (id) => `/api/v1/wallet-transfers/${id}/reverse`, permission: "wallet.reverse", verb: "reverse" },
  EXCHANGE_OUT: { endpoint: (id) => `/api/v1/exchange/transactions/${id}/reverse`, permission: "exchange.reverse", verb: "reverse" },
  EXCHANGE_IN: { endpoint: (id) => `/api/v1/exchange/transactions/${id}/reverse`, permission: "exchange.reverse", verb: "reverse" },
  INCOME: { endpoint: (id) => `/api/v1/income-expense/${id}/reverse`, permission: "wallet.reverse", verb: "void" },
  EXPENSE: { endpoint: (id) => `/api/v1/income-expense/${id}/reverse`, permission: "wallet.reverse", verb: "void" },
  WITHDRAW: { endpoint: (id) => `/api/v1/income-expense/${id}/reverse`, permission: "wallet.reverse", verb: "void" },
  SALE: { endpoint: (id) => `/api/v1/sales/${id}/cancel`, permission: "sale.cancel", verb: "cancel" },
  PURCHASE: { endpoint: (id) => `/api/v1/purchases/${id}/cancel`, permission: "purchase.cancel", verb: "cancel" },
};

/** Burmese name for a ledger entry kind; unknown kinds keep their raw name. */
const REF_LABELS: Record<string, string> = {
  SALE: "အရောင်း", PURCHASE: "အဝယ်", INCOME: "ဝင်ငွေ", EXPENSE: "ထွက်ငွေ", WITHDRAW: "ငွေထုတ်",
  TRANSFER_IN: "လွှဲဝင်", TRANSFER_OUT: "လွှဲထွက်", EXCHANGE_IN: "ငွေလဲဝင်", EXCHANGE_OUT: "ငွေလဲထွက်",
  ADJUSTMENT: "လက်ကျန်ညှိ", ADJUSTMENT_UNDO: "ညှိထားတာ ပြန်ဖျက်", OPENING: "အဖွင့်လက်ကျန်",
  REVERSAL: "ပြန်ဖျက်", CREDIT_COLLECT: "အကြွေးရ", CREDIT_DISBURSE: "အကြွေးပေး",
  REPAIR: "ပြင်ဆင်မှု", REPAIR_DEPOSIT: "ပြင်စရန်", REPAIR_PAYMENT: "ပြင်ခ", MONEY_SERVICE: "ငွေလွှဲဝန်ဆောင်မှု",
  PAWN_ADVANCE: "အပေါင်ထုတ်ပေး", PAWN_REDEMPTION: "အပေါင်ရွေး", PAWN_INTEREST: "အပေါင်အတိုး",
  PAYABLE_PAY: "ပေးရန်ရှင်း", OUTSIDE_COST: "အပြင်ကုန်ကျ", STOCK_TRANSFER: "Stock လွှဲ",
  STOCK_COUNT: "Stock စစ်", STOCK_COUNT_UNDO: "Stock စစ်တာ ပြန်ဖျက်", IMPORT_UNDO: "သွင်းထားတာ ပြန်ဖျက်",
};
const refLabel = (refType: string) => REF_LABELS[refType] ?? refType.replace(/_/g, " ");

export default function WalletLedgerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [data, setData] = useState<Data | null>(null);
  const [page, setPage] = useState(1);
  // Entries per page follow the screen: fewer on a phone, more on a wide monitor.
  const [pageSize, setPageSize] = useState(20);
  useEffect(() => {
    const fit = () => setPageSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // A new page size starts again at page 1 (adjusted during render, not in an effect,
  // so the ledger fetch below only ever runs for the reset page).
  const [prevPageSize, setPrevPageSize] = useState(pageSize);
  if (prevPageSize !== pageSize) {
    setPrevPageSize(pageSize);
    setPage(1);
  }
  const [voidEntry, setVoidEntry] = useState<Entry | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const { hasPerm, me } = useAuth();
  const router = useRouter();
  // Cancelling an income, expense or withdrawal is the owner's alone.
  const ownerOnly = new Set(["INCOME", "EXPENSE", "WITHDRAW"]);

  const load = useCallback(() => {
    api<Data>(`/api/v1/wallets/${id}/ledger?page=${page}&pageSize=${pageSize}`)
      .then(setData)
      .catch((e) => push(e.message, "error"));
  }, [id, page, pageSize, push]);
  useEffect(load, [load]);

  async function confirmVoid() {
    if (!voidEntry?.refId) return;
    const action = VOID_ACTIONS[voidEntry.refType];
    if (!action) return;
    setBusy(true);
    try {
      await api(action.endpoint(voidEntry.refId), { method: "POST", body: { reason: voidReason } });
      push("Voided");
      setVoidEntry(null);
      setVoidReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Void failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <Spinner />;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  const canVoidEntry = (e: Entry) => {
    const action = VOID_ACTIONS[e.refType];
    return Boolean(action && e.refId && !e.reversed && hasPerm(action.permission) && (!ownerOnly.has(e.refType) || canCancelEntry(me?.user.roleName)));
  };
  const description = (e: Entry) => (
    e.refType === "PURCHASE" && e.refId && hasPerm("purchase.view") ? (
      <Link href={`/purchases?purchase=${encodeURIComponent(e.refId)}`} className="font-medium text-brand-600 hover:underline dark:text-brand-300">{e.description ?? e.refId}</Link>
    ) : e.description ?? "—"
  );

  return (
    <div className="mx-auto max-w-5xl space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/wallets" className="inline-flex min-h-9 items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300 sm:min-h-8">
          <ArrowLeft size={14} />ငွေစာရင်းများ
        </Link>
        <div className="min-w-0 flex-1">
          <PageHeader title={<>{data.wallet.name}</>} />
          <p className="truncate text-xs text-gray-500 dark:text-zinc-400">ငွေဝင်ထွက်မှတ်တမ်း · {data.wallet.code} · စုစုပေါင်း {data.total} ခု</p>
        </div>
        <div className="ml-auto shrink-0 text-right">
          <div className="text-[11px] text-gray-500 dark:text-zinc-400">Current balance</div>
          <div className={`whitespace-nowrap text-lg font-bold tabular-nums sm:text-xl ${BigInt(data.wallet.currentBalance) < 0n ? "text-red-600 dark:text-red-400" : ""}`}>{fmtMoney(data.wallet.currentBalance)} <span className="text-sm font-medium text-gray-500 dark:text-zinc-400">{data.wallet.currency}</span></div>
        </div>
      </div>

      {data.entries.length === 0 ? (
        <Card><Empty message="ငွေဝင်ထွက်မှတ်တမ်း မရှိသေးပါ။" actionLabel="ငွေစာရင်းများသို့ ပြန်မည်" onAction={() => router.push("/wallets")} /></Card>
      ) : (
        <>
          {/* Phone: one card per entry, newest first (the API already orders so). */}
          <div className="space-y-2 sm:hidden">
            {data.entries.map((e) => (
              <div key={e.id} className={`rounded-xl border border-gray-200/80 bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none ${e.reversed ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{refLabel(e.refType)}{e.reversed && <span className="ml-1 text-xs font-normal text-gray-400">(voided)</span>}</div>
                    <div className="truncate text-xs text-gray-500 dark:text-zinc-400">{description(e)}</div>
                    <div className="text-[11px] text-gray-400">{fmtDateTime(e.createdAt)}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={`text-base font-bold tabular-nums ${e.direction === "DEBIT" ? "text-brand-600 dark:text-brand-300" : "text-red-600 dark:text-red-400"}`}>
                      {e.direction === "DEBIT" ? "+" : "−"}{fmtMoney(e.amount)}
                    </div>
                    <div className="text-[11px] tabular-nums text-gray-500 dark:text-zinc-400">လက်ကျန် {fmtMoney(e.balanceAfter)}</div>
                  </div>
                </div>
                {canVoidEntry(e) && (
                  <Button size="sm" variant="secondary" className="mt-1.5 min-h-9 w-full px-2 py-1 text-xs" onClick={() => setVoidEntry(e)}>Void</Button>
                )}
              </div>
            ))}
          </div>

          <div className="hidden sm:block">
            <Table headers={["Date", "Type", "Description", "In", "Out", "Balance", ""]} rightAlign={[3, 4, 5]}>
              {data.entries.map((e) => (
                <tr key={e.id} className={e.reversed ? "opacity-60" : ""}>
                  <td className="whitespace-nowrap px-2.5 py-1.5 text-xs text-gray-500 dark:text-zinc-400">{fmtDateTime(e.createdAt)}</td>
                  <td className="whitespace-nowrap px-2.5 py-1.5 text-xs">
                    {refLabel(e.refType)}
                    {e.reversed && <span className="ml-1 text-gray-400">(voided)</span>}
                  </td>
                  <td className="px-2.5 py-1.5 text-xs">{description(e)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-brand-600 dark:text-brand-300">{e.direction === "DEBIT" ? fmtMoney(e.amount) : ""}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-red-600 dark:text-red-400">{e.direction === "CREDIT" ? fmtMoney(e.amount) : ""}</td>
                  <td className="px-2.5 py-1.5 text-right font-medium tabular-nums">{fmtMoney(e.balanceAfter)}</td>
                  <td className="px-1 py-1.5 text-right">
                    {canVoidEntry(e) && (
                      <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs" onClick={() => setVoidEntry(e)}>Void</Button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        </>
      )}

      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-zinc-300">
          <span className="tabular-nums">{(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} / {data.total} ခု</span>
          <span className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" className="min-h-9 sm:min-h-8" disabled={page <= 1} onClick={() => setPage(page - 1)}>အရင်စာမျက်နှာ</Button>
            <span className="tabular-nums">စာမျက်နှာ {page} / {pages}</span>
            <Button variant="secondary" size="sm" className="min-h-9 sm:min-h-8" disabled={page >= pages} onClick={() => setPage(page + 1)}>နောက်စာမျက်နှာ</Button>
          </span>
        </div>
      )}

      <Modal open={!!voidEntry} onClose={() => setVoidEntry(null)} title="Void this record" footer={<>
          <Button variant="secondary" onClick={() => setVoidEntry(null)}>Cancel</Button>
          <Button variant="danger" onClick={confirmVoid} disabled={busy || voidReason.trim().length < 3}>Void</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">
            {voidEntry && (voidEntry.refType === "TRANSFER_OUT" || voidEntry.refType === "TRANSFER_IN")
              ? "Both wallet movements of this transfer will be reversed."
              : voidEntry && (voidEntry.refType === "EXCHANGE_OUT" || voidEntry.refType === "EXCHANGE_IN")
              ? "Both wallet movements of this exchange will be reversed."
              : "The wallet movement will be reversed."} This action is logged.
          </p>
          <Input label="Reason (required)" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
        </div>
      </Modal>
    </div>
  );
}
