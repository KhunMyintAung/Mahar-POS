"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Printer } from "lucide-react";
import { api } from "@/lib/client";
import { useAttemptRef } from "@/lib/useAttemptRef";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, Input, Modal, Select, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { REPAIR_STATUS_LABELS, REPAIR_STATUS_MM, type RepairStatus } from "@/lib/repairStatus";
import { printRepairVoucher } from "@/lib/slipPrint";
import { shopAddressLine } from "@/lib/shopAddress";
import { currencyLanguage, type AppLanguage } from "@/lib/currency";
import { playSuccess } from "@/lib/sound";
import { parseRepairFlow, REPAIR_FLOW_KEY } from "@/lib/repairFlow";
import { autoCollectBlock } from "@/lib/repairHandBack";
import type { RepairVoucherData } from "@/components/RepairVoucher";

/** A repair voucher scanned at the till: the phone goes back to its owner in one step —
 *  the job is marked Delivered, the balance lands in the chosen wallet, and the receipt
 *  (stamped "collected") can be printed. A job already collected just reprints it. */

export interface HandBackJob {
  id: string; jobNo: string; status: string; deviceBrand: string; deviceModel: string;
  customerName?: string | null; customerPhone?: string | null; imei?: string | null; accessories?: string | null;
  problem: string; estimatedCost: string; finalCost: string; paidAmount: string;
  receivedAt: string; deliveredAt?: string | null; trackToken?: string | null;
}
interface Wallet { id: string; name: string; currency: string }

const kyat = (minor: string) => Number(minor) / 100;

export function RepairHandBack({ job, wallets, onClose, autoCollect = false, defaultWalletId = "" }: {
  job: HandBackJob | null; wallets: Wallet[]; onClose: () => void;
  /** Scanned at the POS: a finished, priced job is handed back (ယူပြီး) at once. */
  autoCollect?: boolean;
  /** The till's wallet, where an auto-collected balance lands. */
  defaultWalletId?: string;
}) {
  const cur = useCurrency();
  const { me, hasPerm } = useAuth();
  const { push } = useToast();
  const [current, setCurrent] = useState<HandBackJob | null>(job);
  const [charge, setCharge] = useState("");
  const [walletId, setWalletId] = useState("");
  const [busy, setBusy] = useState(false);
  const handBackAttempt = useAttemptRef();
  const mmk = wallets.filter((w) => w.currency === cur);
  // Record only (Settings → Repairs): handing back takes no money into a wallet.
  const [recordOnly, setRecordOnly] = useState(false);
  const [flowLoaded, setFlowLoaded] = useState(false);
  useEffect(() => {
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${REPAIR_FLOW_KEY}`)
      .then((d) => setRecordOnly(parseRepairFlow(d.settings[REPAIR_FLOW_KEY]).money === "record"))
      .catch(() => {})
      .finally(() => setFlowLoaded(true));
  }, []);

  useEffect(() => {
    // A fresh scan starts from that job's own figures.
    const t = window.setTimeout(() => {
      setCurrent(job);
      if (job) setCharge(String(kyat(Number(job.finalCost) ? job.finalCost : job.estimatedCost) || ""));
      setWalletId(defaultWalletId && mmk.some((w) => w.id === defaultWalletId) ? defaultWalletId : mmk[0]?.id || "");
    }, 0);
    return () => window.clearTimeout(t);
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps -- reset on a new scan only

  // The language the shop's vouchers are in (Settings → Repair voucher), for the receipt.
  const [voucherLang, setVoucherLang] = useState<AppLanguage | null>(null);
  useEffect(() => {
    api<{ printLanguage: AppLanguage }>("/api/v1/settings/repair-voucher")
      .then((d) => setVoucherLang(d.printLanguage))
      .catch(() => {});
  }, []);

  const autoTried = useRef<string | null>(null);
  useEffect(() => {
    // Scan = collected: once the flow setting is known, a finished, priced job is
    // handed back straight away into the till wallet. Anything else stays open
    // with the reason shown, for the cashier to finish by hand.
    if (!current || !autoCollect || !flowLoaded || busy || autoTried.current === current.id) return;
    const canHandBackNow = hasPerm("repair.update") && (hasPerm("wallet.view") || recordOnly);
    if (autoCollectBlock(current, { canHandBack: canHandBackNow, recordOnly, walletId })) return;
    autoTried.current = current.id;
    void handBack();
  });

  if (!current) return null;
  const delivered = current.status === "DELIVERED";
  const cancelled = current.status === "CANCELLED";
  const canHandBack = hasPerm("repair.update") && (hasPerm("wallet.view") || recordOnly);
  const chargeKyat = Number(charge) || 0;
  const paid = kyat(current.paidAmount);
  const balance = Math.max(0, chargeKyat - paid);
  const needsCharge = chargeKyat <= 0 && current.status !== "CANNOT_REPAIR";

  function voucherData(j: HandBackJob): RepairVoucherData {
    return {
      jobNo: j.jobNo,
      at: j.receivedAt,
      shopName: me?.business?.name ?? "Mahar Mini POS",
      shopLogo: me?.business?.logoUrl ?? undefined,
      shopPhone: me?.business?.phone ?? undefined,
      shopAddress: shopAddressLine(me?.business),
      customerName: j.customerName ?? undefined,
      customerPhone: j.customerPhone ?? undefined,
      deviceBrand: j.deviceBrand,
      deviceModel: j.deviceModel,
      imei: j.imei ?? undefined,
      accessories: j.accessories ?? undefined,
      problem: j.problem,
      status: j.status,
      deliveredAt: j.deliveredAt ?? undefined,
      estimatedCost: kyat(j.estimatedCost),
      finalCost: kyat(j.finalCost),
      paidAmount: kyat(j.paidAmount),
      trackUrl: j.trackToken ? `${window.location.origin}/track/${j.trackToken}` : undefined,
      currency: cur,
      language: voucherLang ?? currencyLanguage(cur),
    };
  }

  async function handBack() {
    if (!current) return;
    // Auto-collect can fire before the charge box has been prefilled; the job's own
    // final cost is the charge then, and its balance decides the wallet.
    const effectiveCharge = chargeKyat > 0 ? chargeKyat : kyat(current.finalCost);
    const effectiveBalance = Math.max(0, effectiveCharge - paid);
    setBusy(true);
    try {
      const updated = await api<HandBackJob>(`/api/v1/repairs/${current.id}`, {
        method: "PATCH",
        body: {
          status: "DELIVERED",
          finalCost: chargeKyat > 0 ? String(chargeKyat) : Number(current.finalCost) > 0 ? String(kyat(current.finalCost)) : undefined,
          walletId: effectiveBalance > 0 && !recordOnly ? walletId : undefined,
          clientRef: handBackAttempt.clientRef(),
        },
      });
      handBackAttempt.reset();
      playSuccess();
      push(`${current.jobNo} handed back`);
      setCurrent({ ...current, ...updated, trackToken: current.trackToken });
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const notFinished = !delivered && !cancelled && current.status !== "DONE" && current.status !== "CANNOT_REPAIR";
  function printReceipt() {
    if (!current) return;
    void printRepairVoucher(voucherData(current)).then((ok) => {
      if (!ok) push("The browser blocked the print window. Allow pop-ups for this site and try again.", "error");
    });
  }

  return (
    <Modal open onClose={onClose} title={`${current.jobNo} — ${current.deviceBrand} ${current.deviceModel}`}>
      <div className="space-y-3">
        <div className="space-y-1 text-sm">
          {(current.customerName || current.customerPhone) && (
            <p>{[current.customerName, current.customerPhone].filter(Boolean).join(" · ")}</p>
          )}
          <p className="text-gray-600 dark:text-zinc-300">{current.problem}</p>
          <p>Status: <b>{REPAIR_STATUS_LABELS[current.status as RepairStatus] ?? current.status}</b> {(voucherLang ?? currencyLanguage(cur)) === "mm" && <span className="text-gray-500 dark:text-zinc-400">({REPAIR_STATUS_MM[current.status] ?? current.status})</span>}</p>
        </div>

        {delivered ? (
          <>
            <div className="flex items-center gap-2 rounded-lg bg-green-50 p-3 text-green-800 dark:bg-green-950/40 dark:text-green-300">
              <CheckCircle2 size={20} />
              <div className="text-sm">
                <b>Collected · ဖုန်းရွေးယူပြီး</b>
                {current.deliveredAt && <div>{fmtDateTime(current.deliveredAt)}</div>}
                <div>Paid {fmtMoney(current.paidAmount)}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={printReceipt}><Printer size={16} className="mr-1 inline" />Print receipt</Button>
              <Button onClick={onClose}>Done</Button>
            </div>
          </>
        ) : cancelled ? (
          <>
            <p className="rounded-lg bg-gray-100 p-3 text-sm dark:bg-night-800">This repair was cancelled. Hand it back from the Repairs page if needed.</p>
            <div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>
          </>
        ) : !canHandBack ? (
          <>
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Handing a phone back takes money, which your account cannot do.</p>
            <div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>
          </>
        ) : (
          <>
            {notFinished && (
              <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                ပြင်ဆင်မှု မပြီးသေးပါ — ပြင်ပြီးမှ ယူပြီး လုပ်လို့ရပါမယ်။
              </p>
            )}
            <Input label="Charge (MMK)" inputMode="numeric" value={charge} onChange={(e) => setCharge(e.target.value.replace(/[^\d]/g, ""))} />
            <div className="space-y-0.5 text-sm">
              {paid > 0 && <div className="flex justify-between"><span>Already paid</span><span className="tabular-nums">{fmtMoney(current.paidAmount)}</span></div>}
              <div className="flex justify-between text-base font-bold"><span>To collect now</span><span className="tabular-nums">{balance.toLocaleString("en-US")} MMK</span></div>
            </div>
            {recordOnly && <p className="text-xs text-amber-700 dark:text-amber-300">{"Record only: no money goes into a wallet. Type the day's repair money as Daily Service Income."}</p>}
            {balance > 0 && !recordOnly && (
              <Select label="Receive into wallet" value={walletId} onChange={(e) => setWalletId(e.target.value)}>
                {mmk.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={onClose}>Cancel</Button>
              <Button onClick={handBack} disabled={busy || notFinished || needsCharge || (balance > 0 && !walletId && !recordOnly)}>
                {busy ? "Saving…" : "Hand back"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
