"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, History } from "lucide-react";
import { Button, ConfirmDialog, Modal, Input } from "@/components/ui";
import { ActionsMenu } from "@/components/ActionsMenu";
import { AdminEmpty, AdminPill, AdminSection } from "@/components/AdminUi";
import { fmtDateTime } from "@/lib/format";

interface Pending {
  id: string; months: number; tier: string; amountMinor: number; amountThb: number | null; method: string; slipUrl: string; createdAt: string;
  business: { name: string; phone: string | null; proUntil: string | null };
}
interface Recent {
  id: string; months: number; tier: string; amountMinor: number; amountThb: number | null; method: string; status: string; note: string | null;
  reviewedAt: string | null; createdAt: string; business: { name: string };
}

/** Admin → Payments. The operator reviews each shop's Basic Plan payment: opens the slip, and approves
 *  (which extends that shop's Basic Plan) or rejects with a reason. */
export function AdminProPayments() {
  const [pending, setPending] = useState<Pending[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [slip, setSlip] = useState<string | null>(null);
  const [reject, setReject] = useState<Pending | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [voidTarget, setVoidTarget] = useState<Recent | null>(null);
  const [voidNote, setVoidNote] = useState("");
  const [approveTarget, setApproveTarget] = useState<Pending | null>(null);
  const [recentShown, setRecentShown] = useState(20);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/pro-payments", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Could not load payments");
      setPending(body.data.pending);
      setRecent(body.data.recent);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load payments");
    }
  }, []);
  useEffect(() => {
    const initial = setTimeout(load, 0);
    const timer = setInterval(load, 30_000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);

  async function review(id: string, action: "approve" | "reject" | "void", note?: string) {
    setBusy(id);
    try {
      const res = await fetch(`/api/admin/pro-payments/${id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setReject(null); setRejectNote("");
      setVoidTarget(null); setVoidNote("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  const kyat = (minor: number) => (minor / 100).toLocaleString("en-US");
  const levelName = (tier: string) => (tier === "FULL" ? "Fully Access" : "Basic Plan");
  /** What the payer was asked to send: baht for PromptPay (with the kyat total beside it), kyat otherwise. */
  const asked = (p: { method: string; amountMinor: number; amountThb: number | null }) =>
    p.method === "PROMPAY" && p.amountThb != null ? `${p.amountThb.toLocaleString("en-US")} THB (${kyat(p.amountMinor)} Ks)` : `${kyat(p.amountMinor)} Ks`;
  const methodName = (m: string) => (m === "PROMPAY" ? "PromptPay" : "KBZ Pay");

  return (
    <div className="space-y-2">
      <AdminSection icon={Clock} pad={false} title={`စစ်ဆေးရန် Basic Plan ငွေပေးချေမှုများ (${pending.length})`}
        hint="Slip ကို ဖွင့်ကြည့်ပြီး မှန်မှ အတည်ပြုပါ။ အတည်ပြုလျှင် ဆိုင်၏ Basic Plan သက်တမ်း တိုးသွားမည်။">
        {error && <p className="border-b border-gray-100 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-night-800 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        {pending.length === 0 ? (
          <AdminEmpty title="စစ်ဆေးရန် မရှိပါ" hint="ငွေပေးချေမှု အသစ်များ ရောက်လာလျှင် ဒီမှာ ပေါ်ပါမည်။" />
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-night-800">
            {pending.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 px-2.5 py-2">
                <button type="button" onClick={() => setSlip(p.slipUrl)} className="shrink-0" aria-label="ငွေပေးချေမှု slip ကြည့်မည်">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a data URL slip */}
                  <img src={p.slipUrl} alt="Payment slip" className="h-12 w-12 rounded-lg border border-gray-200 object-cover dark:border-night-700 sm:h-14 sm:w-14" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{p.business.name}</div>
                  <div className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">{p.business.phone || "ဖုန်း မရှိ"} · {fmtDateTime(p.createdAt)}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                    <AdminPill tone="brand">{levelName(p.tier)}</AdminPill>
                    <span>{p.months} လ · <b className="tabular-nums">{asked(p)}</b> · {methodName(p.method)}</span>
                  </div>
                </div>
                <ActionsMenu
                  compact
                  label="လုပ်ဆောင်ချက်"
                  options={[
                    { value: "approve", label: "အတည်ပြုမည်", disabled: busy === p.id },
                    { value: "reject", label: "ငြင်းမည်", danger: true, disabled: busy === p.id },
                  ]}
                  onPick={(value) => {
                    if (value === "approve") setApproveTarget(p);
                    else { setReject(p); setRejectNote(""); }
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </AdminSection>

      <AdminSection icon={History} pad={false} title="မကြာသေးမီ စစ်ဆေးပြီးမှုများ">
        {recent.length === 0 ? (
          <AdminEmpty title="မှတ်တမ်း မရှိသေးပါ" />
        ) : (<>
          <div className="divide-y divide-gray-100 dark:divide-night-800">
            {recent.slice(0, recentShown).map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-medium">{r.business.name}</span>
                <span className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">{levelName(r.tier)} · {r.months} လ · {asked(r)} · {r.reviewedAt ? fmtDateTime(r.reviewedAt) : ""}</span>
                <AdminPill tone={r.status === "APPROVED" ? "green" : r.status === "VOIDED" ? "gray" : "red"}>
                  {r.status === "APPROVED" ? "အတည်ပြုပြီး" : r.status === "VOIDED" ? "ပယ်ဖျက်ပြီး" : "ငြင်းပြီး"}{r.note ? ` · ${r.note}` : ""}
                </AdminPill>
                {r.status === "APPROVED" && (
                  <ActionsMenu
                    compact
                    label="လုပ်ဆောင်ချက်"
                    options={[{ value: "void", label: "ပြန်ဖျက်မည်", danger: true, disabled: busy === r.id }]}
                    onPick={() => { setVoidTarget(r); setVoidNote(""); }}
                  />
                )}
              </div>
            ))}
          </div>
          {recent.length > recentShown && (
            <div className="border-t border-gray-100 px-4 py-2 text-center dark:border-night-800">
              <Button size="sm" variant="ghost" onClick={() => setRecentShown((n) => n + 20)}>နောက်ထပ် ပြမည် ({recent.length - recentShown})</Button>
            </div>
          )}
        </>)}
      </AdminSection>

      <Modal open={Boolean(slip)} onClose={() => setSlip(null)} title="ငွေပေးချေမှု slip" wide>
        {slip && (
          // eslint-disable-next-line @next/next/no-img-element -- a data URL slip
          <img src={slip} alt="Payment slip" className="mx-auto max-h-[70vh] rounded-lg" />
        )}
      </Modal>

      <Modal open={Boolean(reject)} onClose={() => setReject(null)} title={`ငွေပေးချေမှု ငြင်းမည် · ${reject?.business.name ?? ""}`}
        footer={<>
          <Button variant="secondary" onClick={() => setReject(null)}>Cancel</Button>
          <Button variant="danger" disabled={busy === reject?.id} onClick={() => reject && review(reject.id, "reject", rejectNote.trim() || undefined)}>ငြင်းမည်</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">The shop is told it was not confirmed and can submit again. Give a short reason so they know what to fix.</p>
          <Input label="Reason (optional)" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="e.g. slip amount does not match" />
        </div>
      </Modal>

      <Modal open={Boolean(voidTarget)} onClose={() => setVoidTarget(null)} title={`အတည်ပြုမှု ပြန်ဖျက်မည် · ${voidTarget?.business.name ?? ""}`}
        footer={<>
          <Button variant="secondary" onClick={() => setVoidTarget(null)}>Cancel</Button>
          <Button variant="danger" disabled={busy === voidTarget?.id} onClick={() => voidTarget && review(voidTarget.id, "void", voidNote.trim() || undefined)}>ပြန်ဖျက်မည်</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">
            Undoes this approval: the shop&apos;s Basic Plan goes back to the date it had before, as if the payment had never been approved. Use this when it was approved by mistake.
          </p>
          <Input label="Reason (optional)" value={voidNote} onChange={(e) => setVoidNote(e.target.value)} placeholder="e.g. approved the wrong shop" />
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        onConfirm={() => approveTarget && void review(approveTarget.id, "approve")}
        title="ငွေပေးချေမှု အတည်ပြုမည်"
        message={approveTarget ? `"${approveTarget.business.name}" ၏ ${levelName(approveTarget.tier)} ${approveTarget.months} လ (${asked(approveTarget)}) ကို အတည်ပြုမလား။ Basic Plan သက်တမ်း ချက်ချင်း တိုးသွားမည်။ Slip မှန်ကြောင်း စစ်ပြီးမှ လုပ်ပါ။` : ""}
        confirmLabel="အတည်ပြုမည်"
      />
    </div>
  );
}
