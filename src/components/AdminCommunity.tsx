"use client";

import { useEffect, useState } from "react";
import { HeartHandshake, MessageSquareHeart, Trash2 } from "lucide-react";
import { Button, ConfirmDialog, cn } from "@/components/ui";
import { AdminEmpty, AdminPill, AdminSection, adminInput } from "@/components/AdminUi";
import { fmtDateTime } from "@/lib/format";
import type { Donation } from "@/lib/community";

const input = adminInput;

interface FeedbackRow {
  id: string; shopName: string; userName: string; rating: number | null; message: string; shown: boolean; createdAt: string;
}

const blank = { name: "", amount: "", method: "KPay", date: "", note: "" };

/** The About page's community parts: the donations list (typed in by hand, since money comes
 *  in outside the app) and the shops' feedback, each shown there only once picked here. */
export function AdminCommunity() {
  const [donations, setDonations] = useState<Donation[]>([]);
  const [form, setForm] = useState(blank);
  const [feedback, setFeedback] = useState<FeedbackRow[] | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [removeDonation, setRemoveDonation] = useState<Donation | null>(null);
  const [removeRow, setRemoveRow] = useState<FeedbackRow | null>(null);

  useEffect(() => {
    fetch("/api/admin/donations", { cache: "no-store" }).then((r) => r.json()).then((b) => b.ok && setDonations(b.data)).catch(() => {});
    fetch("/api/admin/feedback", { cache: "no-store" }).then((r) => r.json()).then((b) => setFeedback(b.ok ? b.data : [])).catch(() => setFeedback([]));
  }, []);

  async function saveDonations(next: Donation[], done: string) {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/admin/donations", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setDonations(body.data);
      setMsg(done);
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addDonation() {
    const amount = Number(form.amount.replace(/[,\s]/g, ""));
    const item: Donation = { id: Date.now().toString(36), name: form.name.trim(), amount: Math.round(amount), method: form.method.trim(), date: form.date, note: form.note.trim() || undefined };
    if (await saveDonations([...donations, item], "အလှူ ထည့်ပြီးပါပြီ")) setForm(blank);
  }

  async function setShown(row: FeedbackRow, shown: boolean) {
    const res = await fetch("/api/admin/feedback", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: row.id, shown }) });
    if (res.ok) setFeedback((list) => list?.map((f) => (f.id === row.id ? { ...f, shown } : f)) ?? null);
  }

  async function removeFeedback(row: FeedbackRow) {
    const res = await fetch(`/api/admin/feedback?id=${encodeURIComponent(row.id)}`, { method: "DELETE" });
    if (res.ok) setFeedback((list) => list?.filter((f) => f.id !== row.id) ?? null);
  }

  const sorted = [...donations].sort((a, b) => b.amount - a.amount);

  return (
    <div className="grid items-start gap-2 lg:grid-cols-2">
      <AdminSection icon={HeartHandshake} title="အလှူရှင်များ"
        hint={`About page မှာ ${donations.length} ခု ပြထားသည်။ ငွေက app အပြင်မှ ဝင်သဖြင့် လက်ဖြင့် ထည့်ရသည်။`}>
        <div className="space-y-3">
          <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 dark:divide-night-800 dark:border-night-750">
            {sorted.length === 0 && <AdminEmpty title="အလှူ မရှိသေးပါ" hint="အောက်က form ဖြင့် ပထမဆုံး အလှူ ထည့်ပါ။" />}
            {sorted.map((d) => (
              <div key={d.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[13px]">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{d.name}</div>
                  <div className="truncate text-xs text-gray-500 dark:text-zinc-400">{[d.method, d.date, d.note].filter(Boolean).join(" · ")}</div>
                </div>
                <b className="whitespace-nowrap tabular-nums">{`${d.amount.toLocaleString("en-US")} Ks`}</b>
                <button type="button" aria-label="ဖယ်မည်" disabled={busy} onClick={() => setRemoveDonation(d)} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-500/10 dark:hover:text-red-400">
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="အလှူရှင် / ဆိုင် အမည်" className={input} />
            <input value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} inputMode="numeric" placeholder="ပမာဏ (Ks)" className={input} />
            <input value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} placeholder="KPay / Wave / PromptPay" className={input} />
            <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={input} />
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="မှတ်ချက် (မထည့်လည်း ရသည်)" className={cn(input, "sm:col-span-2")} />
          </div>
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={busy || !form.name.trim() || !(Number(form.amount.replace(/[,\s]/g, "")) > 0)} onClick={addDonation}>အလှူ ထည့်မည်</Button>
            {msg && <span className="text-xs text-gray-500 dark:text-zinc-400">{msg}</span>}
          </div>
        </div>
      </AdminSection>

      <AdminSection icon={MessageSquareHeart} title="အသုံးပြုသူ အကြံပြုချက်များ"
        hint="About page မှာ ပြလိုလျှင် ပြမည်ကို အမှန်ခြစ်ပါ။">
        {feedback === null ? <p className="text-sm text-gray-500 dark:text-zinc-400">တင်နေသည်…</p> : feedback.length === 0 ? (
          <AdminEmpty title="အကြံပြုချက် မရှိသေးပါ" />
        ) : (
          <div className="max-h-[32rem] divide-y divide-gray-100 overflow-y-auto rounded-xl border border-gray-200 dark:divide-night-800 dark:border-night-750">
            {feedback.map((f) => (
              <div key={f.id} className="space-y-1 px-2.5 py-2 text-[13px]">
                <div className="flex items-center gap-2">
                  <b className="min-w-0 truncate">{f.shopName}</b>
                  <span className="truncate text-xs text-gray-500 dark:text-zinc-400">{f.userName}</span>
                  {f.rating && <span className="shrink-0 text-xs text-amber-500">{"★".repeat(f.rating)}</span>}
                  {f.shown && <AdminPill tone="green">ပြထား</AdminPill>}
                  <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] tabular-nums text-gray-400 dark:text-zinc-500">{fmtDateTime(f.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap break-words text-gray-700 dark:text-zinc-300">{f.message}</p>
                <div className="flex items-center gap-3 text-xs">
                  <label className="flex min-h-9 items-center gap-1.5">
                    <input type="checkbox" checked={f.shown} onChange={(e) => setShown(f, e.target.checked)} className="h-4 w-4 accent-brand-600" />
                    About page မှာ ပြမည်
                  </label>
                  <button type="button" onClick={() => setRemoveRow(f)} className="ml-auto min-h-9 rounded-lg px-2 text-gray-400 hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-500/10 dark:hover:text-red-400">ဖျက်မည်</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </AdminSection>

      <ConfirmDialog
        open={Boolean(removeDonation)}
        onClose={() => setRemoveDonation(null)}
        onConfirm={() => removeDonation && void saveDonations(donations.filter((x) => x.id !== removeDonation.id), "အလှူ ဖယ်ပြီးပါပြီ")}
        title="အလှူ ဖယ်မည်"
        message={removeDonation ? `"${removeDonation.name}" ကို About page မှ ဖယ်မလား။` : ""}
        confirmLabel="ဖယ်မည်"
        danger
      />
      <ConfirmDialog
        open={Boolean(removeRow)}
        onClose={() => setRemoveRow(null)}
        onConfirm={() => removeRow && void removeFeedback(removeRow)}
        title="အကြံပြုချက် ဖျက်မည်"
        message="ဒီအကြံပြုချက်ကို အပြီးတိုင် ဖျက်မလား။ ပြန်မရနိုင်ပါ။"
        confirmLabel="ဖျက်မည်"
        danger
      />
    </div>
  );
}
