"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, History, Mail, PenLine, RefreshCw, Send, TestTube2 } from "lucide-react";
import { Button, ConfirmDialog, ProgressBar, Segmented, cn } from "@/components/ui";
import { AdminEmpty, AdminPager, AdminPill, AdminSearch, AdminSection, adminInput } from "@/components/AdminUi";
import { fmtDateTime } from "@/lib/format";

interface Log { id: string; to: string; subject: string; kind: string; status: string; error: string | null; createdAt: string }
interface Broadcast { id: string; subject: string; audience: string; recipients: number; sent: number; failed: number; status: string; createdBy: string | null; createdAt: string; finishedAt: string | null }
interface Data {
  configured: boolean; from: string | null;
  domains: { name: string; status: string }[];
  counts: { today: number; week: number; last30: Record<string, number> };
  audiences: { owners: number; users: number };
  logs: { items: Log[]; total: number; page: number; pageSize: number };
  broadcasts: Broadcast[];
}

const STATUS_TONE: Record<string, string> = {
  SENT: "bg-gray-100 text-gray-700 dark:bg-night-800 dark:text-zinc-300",
  sent: "bg-gray-100 text-gray-700 dark:bg-night-800 dark:text-zinc-300",
  delivered: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  opened: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  clicked: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  bounced: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  complained: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  FAILED: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  delivery_delayed: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
};
const KIND_LABEL: Record<string, string> = { WELCOME: "Welcome", RESET: "Password reset", SIGNUP_ALERT: "Sign-up alert", BROADCAST: "Broadcast", TEST: "Test" };

const input = adminInput;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json();
  if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
  return body.data as T;
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-gray-200/80 bg-white p-3 pl-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-brand-500" />
      <div className="text-[11px] font-semibold leading-snug text-gray-500 dark:text-zinc-400">{label}</div>
      <div className={cn("mt-1 text-xl font-bold leading-tight tabular-nums", tone)}>{value}</div>
    </div>
  );
}

/** The admin portal's email desk, in the spirit of Resend's dashboard: what was sent and
 *  what became of it, and a composer for messages to many users at once. */
export function AdminEmail() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  // Composer
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<"owners" | "users" | "custom">("owners");
  const [custom, setCustom] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    const p = new URLSearchParams({ page: String(page), q, kind, status });
    return call<Data>(`/api/admin/email?${p}`);
  }, [page, q, kind, status]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      load().then((d) => { setData(d); setError(""); }).catch((e) => setError(e instanceof Error ? e.message : "Failed"));
    }, 250);
    return () => window.clearTimeout(t);
  }, [load]);

  // While a broadcast is sending, keep its progress current.
  const sending = data?.broadcasts.some((b) => b.status === "SENDING" || b.status === "QUEUED");
  useEffect(() => {
    if (!sending) return;
    const t = window.setInterval(() => { load().then(setData).catch(() => {}); }, 3000);
    return () => window.clearInterval(t);
  }, [sending, load]);

  async function refreshStatuses() {
    setRefreshing(true);
    try {
      const r = await call<{ changed: number }>("/api/admin/email/refresh", { method: "POST" });
      setNote(`${r.changed} status update(s) from Resend`);
      setData(await load());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setRefreshing(false);
    }
  }

  const emails = custom.split(/[\s,;]+/).filter((x) => x.includes("@"));
  const count = audience === "owners" ? data?.audiences.owners ?? 0 : audience === "users" ? data?.audiences.users ?? 0 : new Set(emails.map((e) => e.toLowerCase())).size;
  const ready = subject.trim().length >= 3 && body.trim().length >= 5;

  async function showPreview() {
    try {
      const r = await call<{ html: string }>("/api/admin/email/broadcast", { method: "PUT", body: JSON.stringify({ subject, body }) });
      setPreview(r.html);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    }
  }

  async function send(test: boolean) {
    setBusy(true);
    setNote("");
    try {
      const r = await call<{ to?: string; recipients?: number }>("/api/admin/email/broadcast", {
        method: "POST",
        body: JSON.stringify({ subject, body, audience, emails: audience === "custom" ? emails : undefined, test }),
      });
      setNote(test ? `Test sent to ${r.to}` : `Sending to ${r.recipients} people — progress below`);
      if (!test) { setSubject(""); setBody(""); setCustom(""); setPreview(null); }
      setConfirm(false);
      setData(await load());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  const last30 = data?.counts.last30 ?? {};
  const pages = data ? Math.max(1, Math.ceil(data.logs.total / data.logs.pageSize)) : 1;

  return (
    <div className="space-y-3 sm:space-y-4">
      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</div>}
      {note && <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-800 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-200">{note}</div>}

      {/* Setup + counts */}
      <section className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-gray-200/80 bg-white px-3 py-2.5 text-sm shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none sm:px-4">
        <AdminPill tone={data?.configured ? "green" : "red"}>{data?.configured ? "Resend ချိတ်ပြီး" : "Email မသတ်မှတ်ရသေး"}</AdminPill>
        {data?.from && <span className="min-w-0 truncate text-gray-600 dark:text-zinc-300">From: <b>{data.from}</b></span>}
        {data?.domains.map((d) => (
          <span key={d.name} className="text-gray-600 dark:text-zinc-300">{d.name}: <b className={d.status === "verified" ? "text-brand-700 dark:text-brand-300" : "text-amber-700 dark:text-amber-300"}>{d.status}</b></span>
        ))}
      </section>
      <section className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="ယနေ့ ပို့ပြီး" value={data?.counts.today ?? "-"} />
        <Stat label="နောက်ဆုံး ၇ ရက်" value={data?.counts.week ?? "-"} />
        <Stat label="ရောက်ရှိ (ရက် ၃၀)" value={last30.delivered ?? 0} tone="text-brand-700 dark:text-brand-300" />
        <Stat label="ဖွင့်ဖတ် (ရက် ၃၀)" value={(last30.opened ?? 0) + (last30.clicked ?? 0)} tone="text-brand-600 dark:text-brand-400" />
        <Stat label="ပြန်လာ (ရက် ၃၀)" value={(last30.bounced ?? 0) + (last30.complained ?? 0)} tone="text-red-600 dark:text-red-400" />
        <Stat label="မအောင်မြင် (ရက် ၃၀)" value={last30.FAILED ?? 0} tone="text-red-600 dark:text-red-400" />
      </section>

      {/* Composer: write, preview, test, then send — in that order */}
      <AdminSection icon={PenLine} title="Broadcast အသစ်"
        hint={<>စာကြောင်းလွတ်က အပိုဒ်အသစ်၊ “- ” က bullet၊ **bold**၊ link များ နှိပ်နိုင်ပြီး <code>[button: Open app](https://app.maharpos.shop)</code> က ခလုတ် ဖြစ်မည်။</>}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <span className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">ပို့မည့်သူ</span>
              <Segmented value={audience} ariaLabel="ပို့မည့်သူ"
                options={[
                  { value: "owners", label: `ဆိုင်ပိုင်ရှင်များ (${data?.audiences.owners ?? 0})` },
                  { value: "users", label: `အသုံးပြုသူအားလုံး (${data?.audiences.users ?? 0})` },
                  { value: "custom", label: "ကိုယ်ပိုင် စာရင်း" },
                ]}
                onChange={setAudience} />
            </div>
            {audience === "custom" && (
              <textarea value={custom} onChange={(e) => setCustom(e.target.value)} rows={3} placeholder="Email များ — တစ်ကြောင်းတစ်ခု သို့မဟုတ် ကော်မာဖြင့် ခွဲပါ" className={cn(input, "h-auto py-2")} />
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">ခေါင်းစဉ်</label>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className={input} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">စာကိုယ်</label>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} placeholder={"မင်္ဂလာပါ…\n\n- Feature one\n- Feature two\n\n[button: App ဖွင့်မည်](https://app.maharpos.shop)"} className={cn(input, "h-auto py-2 font-mono text-sm")} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!ready || busy} onClick={showPreview}><Eye size={15} className="mr-1.5" />နမူနာ ကြည့်မည်</Button>
              <Button variant="secondary" disabled={!ready || busy} onClick={() => send(true)}><TestTube2 size={15} className="mr-1.5" />ကိုယ့်ထံ စမ်းပို့မည်</Button>
              <Button disabled={!ready || busy || count === 0 || !data?.configured} onClick={() => setConfirm(true)}><Send size={15} className="mr-1.5" />{count} ဦးထံ ပို့မည်</Button>
            </div>
            {!ready && <p className="text-xs text-gray-400 dark:text-zinc-500">ခေါင်းစဉ် အနည်းဆုံး ၃ လုံးနှင့် စာကိုယ် အနည်းဆုံး ၅ လုံး လိုအပ်သည်။</p>}
          </div>
          <div className="min-h-64 overflow-hidden rounded-xl border border-gray-200 bg-gray-50 dark:border-night-750 dark:bg-night-950">
            {preview ? (
              <iframe title="Email preview" sandbox="" srcDoc={preview} className="h-[28rem] w-full bg-white" />
            ) : (
              <div className="grid h-full min-h-64 place-items-center p-6 text-center text-sm text-gray-400 dark:text-zinc-500">နမူနာ ကြည့်မည်ကို နှိပ်လျှင် လက်ခံသူ မြင်ရမည့်ပုံစံ ပေါ်မည်။</div>
            )}
          </div>
        </div>
      </AdminSection>

      {/* Broadcast history */}
      {data && data.broadcasts.length > 0 && (
        <AdminSection icon={History} pad={false} title="ပို့ပြီးသော broadcast များ">
          <div className="divide-y divide-gray-100 dark:divide-night-800">
            {data.broadcasts.map((b) => {
              const pct = b.recipients ? Math.round(((b.sent + b.failed) / b.recipients) * 100) : 0;
              return (
                <div key={b.id} className="flex flex-wrap items-center gap-3 px-3 py-3 text-sm sm:px-4">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{b.subject}</div>
                    <div className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(b.createdAt)} · {b.audience} · {b.createdBy ?? "admin"}</div>
                  </div>
                  <div className="w-full sm:w-44">
                    <ProgressBar value={pct / 100} label={`${b.sent} ပို့ပြီး · ${b.failed} မအောင်မြင် · စုစုပေါင်း ${b.recipients}`} />
                  </div>
                  <AdminPill tone={b.status === "DONE" ? "green" : b.status === "STOPPED" ? "amber" : "brand"}>
                    {b.status === "STOPPED" ? "ရပ်ထား (quota)" : b.status === "DONE" ? "ပြီးပြီ" : b.status}
                  </AdminPill>
                </div>
              );
            })}
          </div>
        </AdminSection>
      )}

      {/* Log */}
      <AdminSection icon={Mail} pad={false} title={`Email မှတ်တမ်း (${data?.logs.total ?? 0})`}
        hint="App မှ ပို့သော email အားလုံး။ အခြေအနေများကို Resend မှ ရယူပြီး ပြန်တင်မည်ဖြင့် အသစ်ပြင်နိုင်သည်။"
        actions={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <AdminSearch value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="လက်ခံသူ သို့မဟုတ် ခေါင်းစဉ်" className="sm:w-52" />
            <select value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} aria-label="အမျိုးအစား" className={cn(input, "w-auto")}>
              <option value="">အမျိုးအစား အားလုံး</option>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="အခြေအနေ" className={cn(input, "w-auto")}>
              <option value="">အခြေအနေ အားလုံး</option>
              {["SENT", "delivered", "opened", "clicked", "bounced", "complained", "FAILED"].map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
            <Button variant="secondary" disabled={refreshing} onClick={refreshStatuses}><RefreshCw size={15} className={cn("mr-1.5", refreshing && "animate-spin")} />ပြန်တင်မည်</Button>
          </div>
        }>
        {!data ? <p className="px-4 py-8 text-center text-sm text-gray-400 dark:text-zinc-500">တင်နေသည်…</p>
        : data.logs.items.length === 0 ? <AdminEmpty title="Email မတွေ့ပါ" hint="Filter ကို ပြောင်းကြည့်ပါ။" />
        : (<>
          <div className="divide-y divide-gray-100 dark:divide-night-800 md:hidden">
            {data.logs.items.map((l) => (
              <article key={l.id} className="space-y-1 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">{l.to}</span>
                  <span title={l.error ?? ""} className={cn("shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", STATUS_TONE[l.status] ?? STATUS_TONE.SENT)}>{l.status}</span>
                </div>
                <p className="truncate text-xs text-gray-600 dark:text-zinc-300" title={l.error ?? l.subject}>{l.subject}</p>
                <p className="text-[11px] tabular-nums text-gray-400 dark:text-zinc-500">{KIND_LABEL[l.kind] ?? l.kind} · {fmtDateTime(l.createdAt)}</p>
              </article>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-800 dark:bg-night-900/60 dark:text-zinc-400">
                <tr>{["အချိန်", "လက်ခံသူ", "ခေါင်းစဉ်", "အမျိုးအစား", "အခြေအနေ"].map((h) => <th key={h} className="px-3 py-2.5 font-medium first:px-4 last:px-4">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-night-800">
                {data.logs.items.map((l) => (
                  <tr key={l.id} className="hover:bg-gray-50/70 dark:hover:bg-night-800/50">
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(l.createdAt)}</td>
                    <td className="max-w-[16rem] truncate px-3 py-2.5">{l.to}</td>
                    <td className="max-w-[22rem] truncate px-3 py-2.5" title={l.error ?? l.subject}>{l.subject}</td>
                    <td className="px-3 py-2.5 text-xs">{KIND_LABEL[l.kind] ?? l.kind}</td>
                    <td className="px-4 py-2.5"><span title={l.error ?? ""} className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", STATUS_TONE[l.status] ?? STATUS_TONE.SENT)}>{l.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AdminPager page={page} pages={pages} total={data.logs.total} onPage={setPage} />
        </>)}
      </AdminSection>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => send(false)}
        title="Broadcast ပို့မည်"
        message={`"${subject}" ကို ${audience === "owners" ? "ဆိုင်ပိုင်ရှင်" : audience === "users" ? "အသုံးပြုသူ" : "လိပ်စာ"} ${count} ဦးထံ ပို့မလား။ တစ်ဦးချင်း သီးခြား ရရှိမည်။`}
        confirmLabel={`${count} ဦးထံ ပို့မည်`}
      />
    </div>
  );
}
