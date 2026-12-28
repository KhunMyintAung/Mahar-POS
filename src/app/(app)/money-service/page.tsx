"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, ArrowRight } from "lucide-react";
import { api } from "@/lib/client";
import { useAttemptRef } from "@/lib/useAttemptRef";
import { fmtMoney, fmtDateTime } from "@/lib/format";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { PageHeader } from "@/components/PageHeader";

type Kind = "TRANSFER" | "CASHOUT";

interface Record_ {
  id: string; txnNo: string; kind: Kind;
  accountWalletId: string; cashWalletId: string;
  amount: string; fee: string;
  customerName?: string | null; customerPhone?: string | null; note?: string | null;
  createdAt: string; voidedAt?: string | null; voidReason?: string | null;
}

interface Wallet { id: string; name: string; type: string; currency: string; currentBalance: string }

const KIND_LABEL: Record<Kind, string> = { TRANSFER: "Money transfer", CASHOUT: "Cash-out" };

const num = (v: string) => parseFloat(v.replace(/,/g, "")) || 0;

/** Customers' transfers and cash-outs only. The owner's withdrawal is no longer offered
 *  here (the shop asked for it to be removed); its records and /withdraw are untouched. */
export default function MoneyServicePage() {
  const { hasPerm, featureEnabled } = useAuth();
  if (!(hasPerm("wallet.transfer") && featureEnabled("transfers"))) return null;
  return <CustomerMoneyService />;
}

/** Transfers and cash-outs done for customers through the shop's KBZPay / Wave account. The
 *  amount swaps between that account and the drawer; the fee is the shop's, filed as income
 *  (Transfer & Cash-out Fee) so it shows under Other income. */
function CustomerMoneyService() {
  const cur = useCurrency();
  const [records, setRecords] = useState<Record_[] | null>(null);
  const [today, setToday] = useState<{ kind: Kind; count: number; amount: string; fee: string }[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [showNew, setShowNew] = useNewModal();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ kind: "TRANSFER" as Kind, accountWalletId: "", cashWalletId: "", feeWalletId: "", amount: "", fee: "", customerName: "", customerPhone: "", note: "" });
  const [voiding, setVoiding] = useState<Record_ | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [reason, setReason] = useState("");
  const { push } = useToast();
  const { hasPerm } = useAuth();

  const load = useCallback(() => {
    api<{ records: Record_[]; today: { kind: Kind; count: number; amount: string; fee: string }[] }>("/api/v1/money-service?pageSize=100")
      .then((d) => { setRecords(d.records); setToday(d.today); })
      .catch((e) => push(e.message, "error"));
    api<Wallet[]>("/api/v1/wallets").then((list) => setWallets(list.filter((w) => w.currency === cur))).catch(() => {});
  }, [push, cur]);

  useEffect(load, [load]);

  function open(kind: Kind) {
    // The account is the KBZPay / Wave wallet (a mobile wallet), the drawer the cash one.
    const account = wallets.find((w) => w.type === "MOBILE") ?? wallets.find((w) => w.type !== "CASH");
    const cash = wallets.find((w) => w.type === "CASH" && w.id !== account?.id) ?? wallets.find((w) => w.id !== account?.id);
    setForm({ kind, accountWalletId: account?.id ?? "", cashWalletId: cash?.id ?? "", feeWalletId: cash?.id ?? "", amount: "", fee: "", customerName: "", customerPhone: "", note: "" });
    setShowDetails(false);
    setShowNew(true);
  }

  const moneyAttempt = useAttemptRef();
  async function save() {
    setBusy(true);
    try {
      await api("/api/v1/money-service", { method: "POST", body: { ...form, fee: form.fee || "0", clientRef: moneyAttempt.clientRef() } });
      moneyAttempt.reset();
      push(form.kind === "TRANSFER" ? "Money transfer recorded" : "Cash-out recorded");
      setShowNew(false);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function doVoid() {
    if (!voiding) return;
    setBusy(true);
    try {
      await api(`/api/v1/money-service/${voiding.id}/void`, { method: "POST", body: { reason } });
      push("Voided");
      setVoiding(null);
      setReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!records) return <Spinner />;

  const walletName = (id: string) => wallets.find((w) => w.id === id)?.name ?? "-";
  const account = wallets.find((w) => w.id === form.accountWalletId);
  const cash = wallets.find((w) => w.id === form.cashWalletId);
  const amount = num(form.amount);
  const fee = num(form.fee);
  const transfer = form.kind === "TRANSFER";
  const feeTotal = today.reduce((a, t) => a + BigInt(t.fee), 0n);

  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <PageHeader
        title={<>Transfer &amp; Cash-out</>}
        lead={
          <span className="text-xs text-gray-500 dark:text-zinc-400">
            {"KBZPay / Wave · Fee goes into income by itself"}
          </span>
        }
      >
        <Button onClick={() => open("TRANSFER")}><ArrowLeftRight size={16} className="mr-1 inline" />Money transfer</Button>
        <Button variant="secondary" onClick={() => open("CASHOUT")}>Cash-out</Button>
      </PageHeader>

      <div className="grid grid-cols-3 gap-2">
        {(["TRANSFER", "CASHOUT"] as Kind[]).map((k) => {
          const t = today.find((x) => x.kind === k);
          return (
            <Card key={k} className="min-w-0 p-2.5">
              <div className="truncate text-[11px] leading-tight text-gray-500 dark:text-zinc-400">{`Today's ${k === "TRANSFER" ? "transfers" : "cash-outs"}`}</div>
              <div className="truncate text-sm font-bold leading-snug tabular-nums sm:text-base">{fmtMoney(t?.amount ?? "0")}</div>
              <div className="truncate text-[11px] leading-tight text-gray-500 dark:text-zinc-400">{t?.count ?? 0} × · <span>Fee</span> {fmtMoney(t?.fee ?? "0")}</div>
            </Card>
          );
        })}
        <Card className="min-w-0 p-2.5">
          <div className="truncate text-[11px] leading-tight text-gray-500 dark:text-zinc-400">{"Today's fees (income)"}</div>
          <div className="truncate text-sm font-bold leading-snug tabular-nums text-brand-600 dark:text-brand-300 sm:text-base">{fmtMoney(feeTotal.toString())}</div>
          <div className="truncate text-[11px] leading-tight text-gray-500 dark:text-zinc-400">{"Other income"}</div>
        </Card>
      </div>

      {records.length === 0 ? (
        <Card><Empty message="No transfers or cash-outs yet" /></Card>
      ) : (
        <Table headers={["Txn", "Kind", "Money flow", "Amount", ""]} rightAlign={[3]}>
          {records.map((r) => (
            <tr key={r.id} className={cn(r.voidedAt && "text-gray-400 line-through")}>
              <td className="px-2.5 py-1.5 text-xs">
                <span className="font-medium">{r.txnNo}</span>
                <span className="block text-[11px] tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(r.createdAt)}</span>
              </td>
              <td className="px-2.5 py-1.5 text-xs">
                <span className="font-medium">{KIND_LABEL[r.kind]}</span>
                <span className="block text-[11px] text-gray-500 dark:text-zinc-400">
                  {[r.customerName, r.customerPhone].filter(Boolean).join(" · ") || "-"}
                </span>
              </td>
              <td className="px-2.5 py-1.5 text-xs">
                <span className="inline-flex max-w-full items-center gap-1">
                  <span className="truncate">{r.kind === "TRANSFER" ? walletName(r.accountWalletId) : walletName(r.cashWalletId)}</span>
                  <ArrowRight size={12} className="shrink-0 text-gray-400" />
                  <span className="truncate">{r.kind === "TRANSFER" ? walletName(r.cashWalletId) : walletName(r.accountWalletId)}</span>
                </span>
              </td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">
                <span className="font-semibold">{fmtMoney(r.amount)}</span>
                <span className="block text-[11px] text-brand-600 dark:text-brand-300">
                  <span>Fee</span> {fmtMoney(r.fee)}
                </span>
              </td>
              <td className="px-2.5 py-1.5">
                {!r.voidedAt && hasPerm("wallet.reverse") && (
                  <Button size="sm" variant="ghost" onClick={() => { setVoiding(r); setReason(""); }}>Void</Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Modal open={showNew} onClose={() => setShowNew(false)} title={KIND_LABEL[form.kind]}
        footer={<>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button disabled={busy || amount <= 0 || fee < 0 || (!transfer && fee >= amount) || !form.accountWalletId || !form.cashWalletId} onClick={save}>
            {busy ? "Saving..." : "Save"}
          </Button>
        </>}>
        <div className="space-y-2.5">
          <div className="flex gap-1 rounded-lg bg-gray-100 p-1 text-sm dark:bg-night-800">
            {(["TRANSFER", "CASHOUT"] as Kind[]).map((k) => (
              <button key={k} type="button" onClick={() => setForm({ ...form, kind: k })} className={cn("min-h-9 flex-1 whitespace-nowrap rounded-md px-2 font-medium transition", form.kind === k ? "bg-white shadow-sm dark:bg-night-700 dark:text-zinc-50" : "text-gray-500 hover:text-gray-700 dark:text-zinc-400 dark:hover:text-zinc-200")}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input label="Amount" value={form.amount} inputMode="decimal" autoFocus onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="100000" />
            <Input label="Fee (shop's income)" value={form.fee} inputMode="decimal" onChange={(e) => setForm({ ...form, fee: e.target.value })} placeholder="0" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Select label={transfer ? "Send from (KBZPay / Wave)" : "Received into (KBZPay / Wave)"} value={form.accountWalletId} onChange={(e) => setForm({ ...form, accountWalletId: e.target.value })}>
              <option value="">Choose…</option>
              {wallets.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>)}
            </Select>
            <Select label={transfer ? "Cash taken into" : "Cash paid out of"} value={form.cashWalletId} onChange={(e) => setForm({ ...form, cashWalletId: e.target.value })}>
              <option value="">Choose…</option>
              {wallets.filter((w) => w.id !== form.accountWalletId).map((w) => <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>)}
            </Select>
          </div>
          {amount > 0 && account && cash && (
            <div className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm dark:bg-night-800/60">
              {transfer ? (
                <>
                  <div className="flex justify-between"><span>Customer pays in cash</span><b className="tabular-nums">{(amount + fee).toLocaleString()}</b></div>
                  <div className="flex justify-between text-gray-500 dark:text-zinc-400"><span>{account.name}</span><span className="tabular-nums">−{amount.toLocaleString()}</span></div>
                  <div className="flex justify-between text-gray-500 dark:text-zinc-400"><span>{cash.name}</span><span className="tabular-nums">+{(amount + fee).toLocaleString()}</span></div>
                </>
              ) : (
                <>
                  <div className="flex justify-between"><span>Give the customer in cash</span><b className="tabular-nums">{(amount - fee).toLocaleString()}</b></div>
                  <div className="flex justify-between text-gray-500 dark:text-zinc-400"><span>{account.name}</span><span className="tabular-nums">+{amount.toLocaleString()}</span></div>
                  <div className="flex justify-between text-gray-500 dark:text-zinc-400"><span>{cash.name}</span><span className="tabular-nums">−{(amount - fee).toLocaleString()}</span></div>
                </>
              )}
              {fee > 0 && (
                <div className="flex justify-between text-brand-600 dark:text-brand-300">
                  <span>Fee into income · {walletName(form.feeWalletId || form.cashWalletId)}</span>
                  <b className="tabular-nums">{fee.toLocaleString()}</b>
                </div>
              )}
            </div>
          )}
          <div>
            <button
              type="button"
              aria-expanded={showDetails}
              onClick={() => setShowDetails(!showDetails)}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
            >
              {showDetails ? "Hide details" : "Details"}
              <span aria-hidden>{showDetails ? "−" : "+"}</span>
            </button>
            {showDetails && (
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <Input label="Customer name" value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
                <Input label="Customer phone" value={form.customerPhone} inputMode="tel" onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} />
                <Select label="Fee paid into" value={form.feeWalletId} onChange={(e) => setForm({ ...form, feeWalletId: e.target.value })}>
                  <option value="">Same as {transfer ? "cash taken into" : "cash paid out of"}</option>
                  {wallets.map((w) => <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>)}
                </Select>
                <Input label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              </div>
            )}
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title="Void"
        footer={voiding && (<>
          <Button variant="secondary" onClick={() => setVoiding(null)}>Cancel</Button>
          <Button variant="danger" onClick={doVoid} disabled={busy || reason.trim().length < 3}>Void</Button>
        </>)}>
        {voiding && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600 dark:text-zinc-300">
              {voiding.txnNo} · {KIND_LABEL[voiding.kind]} · {fmtMoney(voiding.amount)}. <span>Both wallet movements and the fee will be put back.</span>
            </p>
            <Input label="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
      </Modal>
    </div>
  );
}
