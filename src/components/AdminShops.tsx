"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, Lock, LockOpen } from "lucide-react";
import { Button, ConfirmDialog, Segmented, cn } from "@/components/ui";
import { AdminEmpty, AdminPager, AdminPill, AdminSearch, AdminSection, pageSlice } from "@/components/AdminUi";
import { fmtDateTime } from "@/lib/format";
import { extendProUntil } from "@/lib/plan";

interface Shop {
  id: string; name: string; phone: string | null; city: string | null; address: string | null; country: string; createdAt: string;
  owner: { name: string; email: string | null; username: string } | null;
  users: number; locked: boolean; lastLoginAt: string | null; sales: number; repairs: number;
  plan: "FREE" | "PRO"; tier: "PRO" | "FULL"; proUntil: string | null; proDaysLeft: number;
}

/** Every shop on the service, for the admin: who owns it, how much it is used, and a
 *  switch to lock it (all its accounts off and signed out) or unlock it. */
export function AdminShops() {
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [confirm, setConfirm] = useState<Shop | null>(null);
  const [extendConfirm, setExtendConfirm] = useState<{ shop: Shop; months: number } | null>(null);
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

  async function extend(shop: Shop, proMonths: number) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/shops/${shop.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proMonths }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setShops(await load());
      setExtendConfirm(null);
      setCancelConfirm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  // The date Pro would run to after adding these months (same rule as the server).
  const resultingProUntil = (shop: Shop, months: number) => extendProUntil(shop.proUntil, months);

  const needle = q.trim().toLowerCase();
  const shown = (shops ?? []).filter((s) =>
    (planFilter === "all" || (planFilter === "locked" ? s.locked : s.plan === planFilter)) &&
    (!needle || [s.name, s.owner?.email, s.owner?.username, s.owner?.name, s.phone, s.city, s.address, s.country].some((v) => v?.toLowerCase().includes(needle))));
  const paging = pageSlice(shown, page, 20);
  const planPill = (s: Shop) => (
    <AdminPill tone={s.plan === "PRO" ? "brand" : "gray"}>{s.plan === "PRO" && s.tier === "FULL" ? "FULL" : s.plan}{s.plan === "PRO" ? ` · ${s.proDaysLeft} ရက်` : ""}</AdminPill>
  );
  const shopActions = (s: Shop) => (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant="secondary" disabled={busy} title="Add 1 month of Pro" onClick={() => setExtendConfirm({ shop: s, months: 1 })}>+1 လ</Button>
      <Button size="sm" variant="secondary" disabled={busy} title="Add 12 months of Pro" onClick={() => setExtendConfirm({ shop: s, months: 12 })}>+1 နှစ်</Button>
      {s.plan === "PRO" && <Button size="sm" variant="ghost" disabled={busy} title="End this shop's Pro now" onClick={() => setCancelConfirm(s)}>Plan ရပ်မည်</Button>}
      <Button size="sm" variant={s.locked ? "secondary" : "danger"} disabled={busy} onClick={() => setConfirm(s)}>
        {s.locked ? <><LockOpen size={14} className="mr-1" />ပြန်ဖွင့်မည်</> : <><Lock size={14} className="mr-1" />ပိတ်မည်</>}
      </Button>
    </div>
  );

  return (
    <AdminSection icon={Building2} pad={false} title={`ဆိုင်များ (${shops?.length ?? "…"})`}
      hint="အသစ်ဆုံးမှ အရင်ပြထားသည်။ ဆိုင်ပိတ်လျှင် အကောင့်အားလုံး ပိတ်ပြီး ထွက်သွားမည်၊ data မပျက်ပါ။"
      actions={
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Segmented value={planFilter} ariaLabel="Plan filter"
            options={[{ value: "all", label: "အားလုံး" }, { value: "PRO", label: "Pro" }, { value: "FREE", label: "Free" }, { value: "locked", label: "ပိတ်ထား" }]}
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
            <article key={s.id} className={cn("space-y-2 px-3 py-3", s.locked && "bg-red-50/60 dark:bg-red-500/5")}>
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
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[980px] text-sm">
            <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-800 dark:bg-night-900/60 dark:text-zinc-400">
              <tr>{["ဆိုင်", "Plan", "မြို့", "ပိုင်ရှင်", "အသုံးပြုသူ", "အရောင်း", "Repair", "မှတ်ပုံတင်", "နောက်ဆုံး ဝင်", "လုပ်ဆောင်ချက်"].map((h, i) => <th key={i} className="px-3 py-2.5 font-medium first:px-4 last:px-4">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-night-800">
              {paging.rows.map((s) => (
                <tr key={s.id} className={cn("hover:bg-gray-50/70 dark:hover:bg-night-800/50", s.locked && "bg-red-50/60 dark:bg-red-500/5")}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-gray-500 dark:text-zinc-400">{s.phone}</div>
                  </td>
                  <td className="px-3 py-2.5">{planPill(s)}{s.locked && <div className="mt-1"><AdminPill tone="red">ပိတ်ထား</AdminPill></div>}</td>
                  <td className="px-3 py-2.5">
                    <div className={s.city ? "" : "text-gray-400 dark:text-zinc-500"}>{s.city || "မထည့်ရသေး"}</div>
                    <div className="max-w-44 truncate text-xs text-gray-500 dark:text-zinc-400">{[s.address, s.country].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div>{s.owner?.name ?? "—"}</div>
                    <div className="max-w-48 truncate text-xs text-gray-500 dark:text-zinc-400">{s.owner?.email ?? s.owner?.username ?? ""}</div>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{s.users}</td>
                  <td className="px-3 py-2.5 tabular-nums">{s.sales}</td>
                  <td className="px-3 py-2.5 tabular-nums">{s.repairs}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(s.createdAt)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-gray-500 dark:text-zinc-400">{s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : "—"}</td>
                  <td className="px-4 py-2">{shopActions(s)}</td>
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
      <ConfirmDialog
        open={Boolean(extendConfirm)}
        onClose={() => setExtendConfirm(null)}
        onConfirm={() => extendConfirm && extend(extendConfirm.shop, extendConfirm.months)}
        title="Pro တိုးမည်"
        message={extendConfirm
          ? `Add ${extendConfirm.months === 12 ? "1 year" : `${extendConfirm.months} month`} of Pro to "${extendConfirm.shop.name}"? `
            + `It is now ${extendConfirm.shop.plan === "PRO" ? `Pro with ${extendConfirm.shop.proDaysLeft} day(s) left` : "Free"}. `
            + `Pro will run to ${fmtDateTime(resultingProUntil(extendConfirm.shop, extendConfirm.months).toISOString())}. Do this only after the shop has paid.`
          : ""}
        confirmLabel={extendConfirm?.months === 12 ? "1 နှစ် တိုးမည်" : "1 လ တိုးမည်"}
      />
      <ConfirmDialog
        open={Boolean(cancelConfirm)}
        onClose={() => setCancelConfirm(null)}
        onConfirm={() => cancelConfirm && extend(cancelConfirm, 0)}
        title="Pro plan ရပ်မည်"
        message={cancelConfirm
          ? `End "${cancelConfirm.name}" Pro now? It goes back to Free immediately and the Pro features are hidden. No data is deleted, and you can add Pro again later.`
          : ""}
        confirmLabel="Plan ရပ်မည်"
        danger
      />
    </AdminSection>
  );
}
