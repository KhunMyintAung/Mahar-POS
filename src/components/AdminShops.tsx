"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { Button, ConfirmDialog, Input, Modal, Segmented, cn } from "@/components/ui";
import { ActionsMenu } from "@/components/ActionsMenu";
import { AdminEmpty, AdminPager, AdminPill, AdminSearch, AdminSection, pageSlice } from "@/components/AdminUi";
import { fmtDateTime } from "@/lib/format";
import { extendProUntil, isValidProExtension } from "@/lib/plan";

interface Shop {
  id: string; name: string; phone: string | null; city: string | null; address: string | null; country: string; createdAt: string;
  owner: { name: string; email: string | null; username: string } | null;
  users: number; locked: boolean; lastLoginAt: string | null; sales: number; repairs: number;
  plan: "FREE" | "PRO"; tier: "PRO" | "FULL"; proUntil: string | null; proDaysLeft: number; paidBadge: boolean;
}

/** Every shop on the service, for the admin: who owns it, how much it is used, and a
 *  switch to lock it (all its accounts off and signed out) or unlock it. */
export function AdminShops() {
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [confirm, setConfirm] = useState<Shop | null>(null);
  const [extendShop, setExtendShop] = useState<Shop | null>(null);
  const [extendMonths, setExtendMonths] = useState("1");
  const [extendDays, setExtendDays] = useState("0");
  const [extendPaid, setExtendPaid] = useState(true);
  const [cancelConfirm, setCancelConfirm] = useState<Shop | null>(null);
  const [busy, setBusy] = useState(false);
  const [planFilter, setPlanFilter] = useState<"all" | "PRO" | "FREE" | "locked">("all");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/shops", { cache: "no-store" });
    const body = await res.json();
    if (!res.ok || !body.ok) throw new Error(body.error || "Could not load shops");
    return body.data.shops as Shop[];
  }, []);

  useEffect(() => {
    load().then(setShops).catch((e) => setError(e instanceof Error ? e.message : "Could not load shops"));
  }, [load]);

  async function toggle(shop: Shop) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/shops/${shop.id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locked: !shop.locked }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setShops(await load());
      setConfirm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function extend(shop: Shop, proMonths: number, proDays = 0, paidBadge?: boolean) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/shops/${shop.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(paidBadge === undefined ? { proMonths, proDays } : { proMonths, proDays, paidBadge }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setShops(await load());
      setExtendShop(null);
      setCancelConfirm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  // Flip only the paid badge mark (bought vs granted), plan dates untouched.
  async function toggleBadge(shop: Shop) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/shops/${shop.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paidBadge: !shop.paidBadge }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setShops(await load());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  // The date Basic Plan would run to after adding these months + days (same rule as the server).
  const extendMonthsN = Number(extendMonths);
  const extendDaysN = Number(extendDays);
  const extendValid = extendMonths.trim() !== "" && extendDays.trim() !== ""
    && isValidProExtension(extendMonthsN, extendDaysN) && extendMonthsN + extendDaysN > 0;

  const needle = q.trim().toLowerCase();
  const shown = (shops ?? []).filter((s) =>
    (planFilter === "all" || (planFilter === "locked" ? s.locked : s.plan === planFilter)) &&
    (!needle || [s.name, s.owner?.email, s.owner?.username, s.owner?.name, s.phone, s.city, s.address, s.country].some((v) => v?.toLowerCase().includes(needle))));
  const paging = pageSlice(shown, page, 20);
  const planPill = (s: Shop) => (
    <span className="inline-flex flex-wrap items-center gap-1">
      <AdminPill tone={s.plan === "PRO" ? "brand" : "gray"}>{s.plan === "PRO" && s.tier === "FULL" ? "FULL" : s.plan}{s.plan === "PRO" ? ` · ${s.proDaysLeft} ရက်` : ""}</AdminPill>
      {s.plan === "PRO" && s.paidBadge && <AdminPill tone="brand">Paid badge</AdminPill>}
    </span>
  );
  const shopActions = (s: Shop) => (
    <ActionsMenu
      compact
      label="လုပ်ဆောင်ချက်"
      options={[
        { value: "extend", label: "Plan တိုးမည် (လ + ရက်)", disabled: busy },
        { value: "badge", label: s.paidBadge ? "Paid badge ဖျောက်မည်" : "Paid badge ပြမည် (ဝယ်သုံး)", disabled: busy },
        { value: "cancel", label: "Plan ရပ်မည်", danger: true, disabled: busy, hidden: s.plan !== "PRO" },
        s.locked
          ? { value: "unlock", label: "ဆိုင် ပြန်ဖွင့်မည်", disabled: busy }
          : { value: "lock", label: "ဆိုင် ပိတ်မည်", danger: true, disabled: busy },
      ]}
      onPick={(value) => {
        if (value === "extend") { setExtendShop(s); setExtendMonths("1"); setExtendDays("0"); setExtendPaid(s.paidBadge); }
        else if (value === "badge") void toggleBadge(s);
        else if (value === "cancel") setCancelConfirm(s);
        else setConfirm(s);
      }}
    />
  );

  return (
    <AdminSection icon={Building2} pad={false} title={`ဆိုင်များ (${shops?.length ?? "…"})`}
      hint="အသစ်ဆုံးမှ အရင်ပြထားသည်။ ဆိုင်ပိတ်လျှင် အကောင့်အားလုံး ပိတ်ပြီး ထွက်သွားမည်၊ data မပျက်ပါ။"
      actions={
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Segmented value={planFilter} ariaLabel="Plan filter"
            options={[{ value: "all", label: "အားလုံး" }, { value: "PRO", label: "Basic Plan" }, { value: "FREE", label: "Free" }, { value: "locked", label: "ပိတ်ထား" }]}
            onChange={(v) => { setPlanFilter(v); setPage(1); }} />
          <AdminSearch value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="ဆိုင်, မြို့, ပိုင်ရှင်, email, ဖုန်း" className="sm:w-64" />
        </div>
      }>
      {error && <p className="border-b border-gray-100 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-night-800 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {!shops ? <p className="px-4 py-8 text-center text-sm text-gray-400 dark:text-zinc-500">တင်နေသည်…</p>
      : shown.length === 0 ? <AdminEmpty title="ဆိုင် မတွေ့ပါ" hint="ရှာထားသော စာလုံး သို့မဟုတ် filter ကို ပြောင်းကြည့်ပါ။" />
      : (<>
        <div className="divide-y divide-gray-100 dark:divide-night-800 lg:hidden">
          {paging.rows.map((s) => (
            <article key={s.id} className={cn("space-y-1 px-2.5 py-2", s.locked && "bg-red-50/60 dark:bg-red-500/5")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{s.name}</p>
                  <p className="truncate text-xs text-gray-500 dark:text-zinc-400">{[s.city, s.phone].filter(Boolean).join(" · ") || "မြို့ မထည့်ရသေး"}</p>
                </div>
                <span className="flex shrink-0 flex-col items-end gap-1">{planPill(s)}{s.locked && <AdminPill tone="red">ပိတ်ထား</AdminPill>}</span>
              </div>
              <p className="truncate text-xs text-gray-500 dark:text-zinc-400">{s.owner?.name ?? "—"} · {s.owner?.email ?? s.owner?.username ?? ""}</p>
              <p className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">
                အသုံးပြုသူ {s.users} · အရောင်း {s.sales} · repair {s.repairs} · နောက်ဆုံး ဝင် {s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : "—"}
              </p>
              {shopActions(s)}
            </article>
          ))}
        </div>
        <div className="hidden lg:block">
          <table className="admin-table">
            <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-800 dark:bg-night-900/60 dark:text-zinc-400">
              <tr>{["ဆိုင်", "Plan", "မြို့", "ပိုင်ရှင်", "အသုံးပြုသူ", "အရောင်း", "Repair", "မှတ်ပုံတင်", "နောက်ဆုံး ဝင်", "လုပ်ဆောင်ချက်"].map((h, i) => <th key={i} className={i >= 4 && i <= 6 ? "text-right" : undefined}>{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-night-800">
              {paging.rows.map((s) => (
                <tr key={s.id} className={cn("hover:bg-gray-50/70 dark:hover:bg-night-800/50", s.locked && "bg-red-50/60 dark:bg-red-500/5")}>
                  <td>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-gray-500 dark:text-zinc-400">{s.phone}</div>
                  </td>
                  <td>{planPill(s)}{s.locked && <div className="mt-0.5"><AdminPill tone="red">ပိတ်ထား</AdminPill></div>}</td>
                  <td>
                    <div className={s.city ? "" : "text-gray-400 dark:text-zinc-500"}>{s.city || "မထည့်ရသေး"}</div>
                    <div className="max-w-44 truncate text-xs text-gray-500 dark:text-zinc-400">{[s.address, s.country].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td>
                    <div>{s.owner?.name ?? "—"}</div>
                    <div className="max-w-48 truncate text-xs text-gray-500 dark:text-zinc-400">{s.owner?.email ?? s.owner?.username ?? ""}</div>
                  </td>
                  <td className="text-right tabular-nums">{s.users}</td>
                  <td className="text-right tabular-nums">{s.sales}</td>
                  <td className="text-right tabular-nums">{s.repairs}</td>
                  <td className="whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(s.createdAt)}</td>
                  <td className="whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">{s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : "—"}</td>
                  <td>{shopActions(s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <AdminPager page={paging.page} pages={paging.pages} total={shown.length} onPage={setPage} />
      </>)}
      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && toggle(confirm)}
        title={confirm?.locked ? "ဆိုင် ပြန်ဖွင့်မည်" : "ဆိုင် ပိတ်မည်"}
        message={confirm ? (confirm.locked
          ? `Switch "${confirm.name}" back on? Its ${confirm.users} account(s) can sign in again.`
          : `Lock "${confirm.name}"? Its ${confirm.users} account(s) are switched off and signed out. No data is deleted.`) : ""}
        confirmLabel={confirm?.locked ? "ပြန်ဖွင့်မည်" : "ပိတ်မည်"}
        danger={!confirm?.locked}
      />
      <Modal open={Boolean(extendShop)} onClose={() => setExtendShop(null)} title="Plan တိုးမည်"
        footer={<>
          <Button variant="secondary" onClick={() => setExtendShop(null)}>မလုပ်ပါ</Button>
          <Button disabled={busy || !extendValid}
            onClick={() => extendShop && extend(extendShop, extendMonthsN, extendDaysN, extendPaid)}>တိုးမည်</Button>
        </>}>
        {extendShop && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600 dark:text-zinc-300">
              {extendShop.name} — {extendShop.plan === "PRO" ? `Basic Plan ${extendShop.proDaysLeft} ရက် ကျန်` : "Free"}
              {extendShop.proUntil ? ` (${fmtDateTime(extendShop.proUntil)} အထိ)` : ""}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[{ m: 1, d: 0, label: "+1 လ" }, { m: 6, d: 0, label: "+6 လ" }, { m: 12, d: 0, label: "+1 နှစ်" }, { m: 0, d: 7, label: "+7 ရက်" }, { m: 0, d: 30, label: "+30 ရက်" }].map((c) => (
                <button key={c.label} type="button"
                  onClick={() => { setExtendMonths(String(c.m)); setExtendDays(String(c.d)); }}
                  className={cn("h-8 rounded-full border px-3 text-xs font-medium",
                    extendMonthsN === c.m && extendDaysN === c.d
                      ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
                      : "border-gray-300 text-gray-600 dark:border-night-700 dark:text-zinc-300")}>
                  {c.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input label="လ (0–120)" inputMode="numeric" value={extendMonths}
                onChange={(e) => setExtendMonths(e.target.value.replace(/[^0-9]/g, ""))} />
              <Input label="ရက် (0–366)" inputMode="numeric" value={extendDays}
                onChange={(e) => setExtendDays(e.target.value.replace(/[^0-9]/g, ""))} />
            </div>
            {extendValid ? (
              <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950/40 dark:text-green-200">
                {fmtDateTime(extendProUntil(extendShop.proUntil, extendMonthsN, new Date(), extendDaysN).toISOString())} အထိ ရပါမည်။
                တိုးသည့်ရက်နှင့် မှတ်တမ်းကို ဆိုင်ဘက်မှာလည်း မြင်ရပါမည်။
              </p>
            ) : (
              <p className="text-sm text-red-600 dark:text-red-400">လ သို့မဟုတ် ရက် အနည်းဆုံး တစ်ခု ထည့်ပါ။</p>
            )}
            <div className="space-y-1.5">
              <Segmented value={extendPaid ? "paid" : "free"} ariaLabel="Paid badge"
                options={[{ value: "paid", label: "ဝယ်သုံးသည် — badge ပြမည်" }, { value: "free", label: "အခမဲ့ တိုးပေးသည် — badge မပြပါ" }]}
                onChange={(v) => setExtendPaid(v === "paid")} />
              <p className="text-xs text-gray-500 dark:text-zinc-400">ဝယ်သုံးဆိုင်ပဲ paid badge ပေါ်ပါမည်။ Trial နဲ့ အခမဲ့ တိုးပေးထားတာဆို badge မပေါ်ပါ။</p>
            </div>
            <p className="text-xs text-gray-500 dark:text-zinc-400">ငွေရပြီးမှ တိုးပါ။ ကျန်ရက်ပေါ်မှာ ထပ်ပေါင်းပေးပါသည်။</p>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={Boolean(cancelConfirm)}
        onClose={() => setCancelConfirm(null)}
        onConfirm={() => cancelConfirm && extend(cancelConfirm, 0)}
        title="Basic Plan plan ရပ်မည်"
        message={cancelConfirm
          ? `End "${cancelConfirm.name}" Basic Plan now? It goes back to Free immediately and the Basic Plan features are hidden. No data is deleted, and you can add Basic Plan again later.`
          : ""}
        confirmLabel="Plan ရပ်မည်"
        danger
      />
    </AdminSection>
  );
}
