"use client";

import { useCallback, useEffect, useState } from "react";
import { MaharLogo } from "@/components/MaharLogo";
import { Activity, BarChart3, Bot, Building2, CreditCard, HeartHandshake, Lock, Mail, Megaphone, RefreshCw, ShieldCheck, UserCheck, UserPlus, Users } from "lucide-react";
import { Button, Card, ConfirmDialog, Input, Modal, Segmented, Select, Spinner, cn } from "@/components/ui";
import { AdminEmpty, AdminPager, AdminPill, AdminSearch, AdminSection, pageSlice } from "@/components/AdminUi";
import { ActionsMenu } from "@/components/ActionsMenu";
import { fmtDateTime } from "@/lib/format";
import { deviceInfo } from "@/lib/deviceInfo";
import dynamic from "next/dynamic";

// Each tab is its own chunk, loaded when opened: the overview carries recharts
// and the other tabs are never opened on most visits, so none of them belong
// in the admin page's first bundle.
const AdminOverview = dynamic(() => import("@/components/AdminOverview").then((m) => m.AdminOverview));
const AdminShops = dynamic(() => import("@/components/AdminShops").then((m) => m.AdminShops));
const AdminProPayments = dynamic(() => import("@/components/AdminProPayments").then((m) => m.AdminProPayments));
const AdminEmail = dynamic(() => import("@/components/AdminEmail").then((m) => m.AdminEmail));
const AdminAnnouncement = dynamic(() => import("@/components/AdminAnnouncement").then((m) => m.AdminAnnouncement));
const AdminCommunity = dynamic(() => import("@/components/AdminCommunity").then((m) => m.AdminCommunity));
const AdminAiQuestions = dynamic(() => import("@/components/AdminAiQuestions").then((m) => m.AdminAiQuestions));

type Tab = "overview" | "shops" | "payments" | "users" | "activity" | "email" | "announcement" | "community" | "ai";

/** Workflow order: look at the whole service, run the shops and their people,
 *  take the money, watch what happens, then talk to everyone. */
const NAV: { group: string; tabs: { key: Tab; label: string; en: string; icon: typeof Users }[] }[] = [
  { group: "စီမံခန့်ခွဲမှု", tabs: [
    { key: "overview", label: "ခြုံငုံသုံးသပ်ချက်", en: "Overview", icon: BarChart3 },
    { key: "shops", label: "ဆိုင်များ", en: "Shops", icon: Building2 },
    { key: "users", label: "အသုံးပြုသူများ", en: "Users", icon: Users },
    { key: "payments", label: "ငွေပေးချေမှုများ", en: "Payments", icon: CreditCard },
  ] },
  { group: "စောင့်ကြည့်မှု", tabs: [
    { key: "activity", label: "လုပ်ဆောင်ချက် မှတ်တမ်း", en: "Activity", icon: Activity },
    { key: "ai", label: "AI မေးခွန်းများ", en: "AI Questions", icon: Bot },
  ] },
  { group: "ဆက်သွယ်ရန်", tabs: [
    { key: "email", label: "အီးမေးလ်", en: "Email", icon: Mail },
    { key: "announcement", label: "ကြေညာချက်", en: "Announcement", icon: Megaphone },
    { key: "community", label: "အလှူနှင့် အကြံပြုချက်", en: "Donations & Feedback", icon: HeartHandshake },
  ] },
];
const ALL_TABS = NAV.flatMap((g) => g.tabs);

interface AdminStats {
  registeredAccounts: number;
  registeredUsers: number;
  enabledUsers: number;
  activeUsers: number;
  registeredToday: number;
  registrationAuditRecords: number;
  /** False when nobody is signed in: the figures are there, the lists are not. */
  detailed: boolean;
  users: {
    id: string;
    name: string;
    username: string;
    businessName: string;
    active: boolean;
    registeredToday: boolean;
    hasValidSession: boolean;
    lastSessionAt: string | null;
    lastIp: string | null;
    lastUserAgent: string | null;
    createdAt: string;
  }[];
  activityLogs: {
    id: string;
    // Null unless an admin is signed in: the feed is public, the names are not.
    businessName: string | null;
    userDisplayName: string | null;
    username: string | null;
    action: string;
    module: string;
    resourceType: string | null;
    reason: string | null;
    ip: string | null;
    userAgent: string | null;
    createdAt: string;
  }[];
  updatedAt: string;
}

const stats = [
  { key: "registeredAccounts", label: "မှတ်ပုံတင်ထားသော ဆိုင်များ", icon: Building2, go: "users-all" },
  { key: "registeredUsers", label: "မှတ်ပုံတင်ထားသော အသုံးပြုသူများ", icon: Users, go: null },
  { key: "activeUsers", label: "ဝင်ရောက်ထားသော session များ", icon: ShieldCheck, go: null },
  { key: "enabledUsers", label: "ဖွင့်ထားသော အကောင့်များ", icon: UserCheck, go: null },
  { key: "registeredToday", label: "ယနေ့ မှတ်ပုံတင်မှုများ", icon: UserPlus, go: "users-today" },
  { key: "registrationAuditRecords", label: "မှတ်ပုံတင် မှတ်တမ်းများ", icon: Activity, go: "activity" },
] as const;

type UserAction = "enable" | "disable" | "signout" | "reset";

/** Exact time in Myanmar, with seconds: "25 Dec 2026, 14:27:23". */
const fmtExact = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Yangon", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });

/** "Redmi Note 8 Pro" over "Android 14 · Chrome 131", raw string as tooltip. */
function DeviceCell({ userAgent, ip }: { userAgent?: string | null; ip?: string | null }) {
  const device = deviceInfo(userAgent);
  if (!device && !ip) return <span className="text-gray-400 dark:text-zinc-500">—</span>;
  return (
    <span className="block leading-tight" title={userAgent ?? undefined}>
      {device && <span className="block font-medium">{device.device}</span>}
      <span className="block text-[11px] text-gray-500 dark:text-zinc-400">
        {[device?.os, device?.browser, ip].filter(Boolean).join(" · ")}
      </span>
    </span>
  );
}

export default function AdminPage() {
  // null until the first response arrives, so the page does not flash empty figures.
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [data, setData] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [passcode, setPasscode] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [userScope, setUserScope] = useState<"all" | "today">("all");
  const [userPage, setUserPage] = useState(1);
  const [activityQuery, setActivityQuery] = useState("");
  const [activityAction, setActivityAction] = useState("");
  const [activityPage, setActivityPage] = useState(1);
  const [tab, setTab] = useState<Tab>("overview");
  const [userBusy, setUserBusy] = useState<string | null>(null);
  const [userNote, setUserNote] = useState("");
  const [confirmAction, setConfirmAction] = useState<{ id: string; action: UserAction; label: string } | null>(null);

  // Access follows from the signed-in account alone. Nothing is typed to get in.
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/stats", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body.error || "Unable to load statistics");
      setData(body.data);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load statistics");
    } finally {
      setLoading(false);
      setLoadedOnce(true);
    }
  }, []);

  const unlock = useCallback(async () => {
    setUnlocking(true);
    setUnlockError("");
    try {
      const response = await fetch("/api/admin/unlock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.ok) throw new Error(body?.error || "Wrong passcode.");
      setPasscode("");
      // The cookie is set; the same endpoint now answers with the names filled in.
      await load();
    } catch (unlockFailure) {
      setUnlockError(unlockFailure instanceof Error ? unlockFailure.message : "Wrong passcode.");
    } finally {
      setUnlocking(false);
    }
  }, [passcode, load]);

  useEffect(() => {
    const firstLoad = window.setTimeout(() => load(), 0);
    const timer = window.setInterval(() => load(), 30_000);
    return () => {
      window.clearTimeout(firstLoad);
      window.clearInterval(timer);
    };
  }, [load]);

  // Setting a password by hand, for an account whose email is wrong or missing.
  const [pwFor, setPwFor] = useState<{ id: string; username: string } | null>(null);
  const [newPw, setNewPw] = useState("");
  const [pwShown, setPwShown] = useState(false);
  const setPassword = async () => {
    if (!pwFor) return;
    setUserBusy(pwFor.id);
    setUserNote("");
    try {
      const response = await fetch(`/api/admin/users/${pwFor.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "setpassword", password: newPw }) });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body.error || "Failed");
      setUserNote(`New password set for ${pwFor.username}. They are signed out everywhere and can sign in with it now.`);
      setPwFor(null);
      setNewPw("");
      await load();
    } catch (failure) {
      setUserNote(failure instanceof Error ? failure.message : "Failed");
    } finally {
      setUserBusy(null);
    }
  };
  /** A password that is easy to read out over the phone: no 0/O or 1/l to mix up. */
  const makePassword = () => {
    const letters = "abcdefghjkmnpqrstuvwxyz", digits = "23456789";
    const pick = (set: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (v) => set[v % set.length]).join("");
    setNewPw(`${pick(letters, 4)}${pick(digits, 4)}`);
    setPwShown(true);
  };

  /** Switch an account on or off, sign it out everywhere, or email it a reset link. */
  const runUserAction = async (id: string, action: UserAction) => {
    setUserBusy(id);
    setUserNote("");
    try {
      const response = await fetch(`/api/admin/users/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body.error || "Failed");
      setUserNote(action === "reset" ? `Reset link sent to ${body.data.sentTo}` : action === "signout" ? `Signed out of ${body.data.signedOut} device(s)` : `Account ${action === "enable" ? "switched on" : "switched off"}`);
      await load();
    } catch (failure) {
      setUserNote(failure instanceof Error ? failure.message : "Failed");
    } finally {
      setUserBusy(null);
    }
  };
  const userAction = (id: string, action: UserAction, label: string) => {
    if (action === "enable") void runUserAction(id, action);
    else setConfirmAction({ id, action, label });
  };

  const needle = query.trim().toLowerCase();
  const scopedUsers = (data?.users ?? []).filter((user) => userScope === "all" || user.registeredToday);
  const visibleUsers = scopedUsers.filter((user) =>
    !needle ||
    user.username.toLowerCase().includes(needle) ||
    user.name.toLowerCase().includes(needle) ||
    user.businessName.toLowerCase().includes(needle) ||
    user.lastIp?.includes(needle) ||
    deviceInfo(user.lastUserAgent)?.device.toLowerCase().includes(needle)
  );
  const userPaging = pageSlice(visibleUsers, userPage, 20);
  const named = data?.detailed ?? false;
  const activityNeedle = activityQuery.trim().toLowerCase();
  const activityActions = [...new Set((data?.activityLogs ?? []).map((log) => log.action))].sort();
  const visibleActivity = (data?.activityLogs ?? []).filter((log) =>
    (!activityAction || log.action === activityAction) &&
    (!activityNeedle ||
      log.username?.toLowerCase().includes(activityNeedle) ||
      log.userDisplayName?.toLowerCase().includes(activityNeedle) ||
      log.businessName?.toLowerCase().includes(activityNeedle) ||
      log.module.toLowerCase().includes(activityNeedle) ||
      log.resourceType?.toLowerCase().includes(activityNeedle) ||
      log.ip?.includes(activityNeedle) ||
      deviceInfo(log.userAgent)?.device.toLowerCase().includes(activityNeedle))
  );
  const activityPaging = pageSlice(visibleActivity, activityPage, 30);
  const current = ALL_TABS.find((t) => t.key === tab) ?? ALL_TABS[0];

  // Wait for the first response rather than flashing zeroes.
  if (!loadedOnce) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4 dark:bg-night-950">
        <Spinner />
      </main>
    );
  }

  // The figures are open to anyone; the names behind them are not. Whoever runs the
  // platform types the passcode once and the page fills in.
  if (!named) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-8 dark:bg-night-950">
        <Card className="w-full max-w-sm space-y-4">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-brand-50 p-1.5 dark:bg-brand-500/15"><MaharLogo size={30} /></div>
            <div className="min-w-0">
              <h1 className="font-bold leading-snug">Mahar POS Admin</h1>
              <p className="text-xs text-gray-500 dark:text-zinc-400">Grand Admin Portal · ဆက်ရန် passcode ထည့်ပါ</p>
            </div>
            <Lock size={16} className="ml-auto shrink-0 text-brand-600 dark:text-brand-400" />
          </div>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              unlock();
            }}
          >
            <Input
              label="Passcode"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              autoFocus
              autoComplete="current-password"
              placeholder="Passcode"
            />
            {unlockError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{unlockError}</p>}
            <Button type="submit" className="w-full" disabled={unlocking || !passcode}>
              {unlocking ? "စစ်ဆေးနေသည်…" : "ဖွင့်မည်"}
            </Button>
          </form>
        </Card>
      </main>
    );
  }

  const userButtons = (user: AdminStats["users"][number]) => (
    <ActionsMenu
      compact
      label="လုပ်ဆောင်ချက်"
      options={[
        user.active
          ? { value: "disable", label: "ပိတ်မည်", danger: true, disabled: userBusy === user.id }
          : { value: "enable", label: "ဖွင့်မည်", disabled: userBusy === user.id },
        { value: "signout", label: "ထွက်စေမည်", disabled: userBusy === user.id || !user.hasValidSession },
        { value: "reset", label: "Reset link ပို့မည်", disabled: userBusy === user.id },
        { value: "password", label: "စကားဝှက် သတ်မှတ်မည်", disabled: userBusy === user.id },
      ]}
      onPick={(value) => {
        if (value === "disable") userAction(user.id, "disable", `${user.username} အကောင့်ကို ပိတ်ပြီး device အားလုံးမှ ထွက်စေမလား`);
        else if (value === "enable") userAction(user.id, "enable", "");
        else if (value === "signout") userAction(user.id, "signout", `${user.username} ကို device အားလုံးမှ ထွက်စေမလား`);
        else if (value === "reset") userAction(user.id, "reset", `${user.username} ထံ စကားဝှက် ပြန်သတ်မှတ်ရန် link ပို့မလား`);
        else if (value === "password") { setPwFor({ id: user.id, username: user.username }); setNewPw(""); setPwShown(false); }
      }}
    />
  );

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-night-950">
      {/* Sticky header: brand, where you are, refresh — always within thumb reach. */}
      <header className="sticky top-0 z-30 border-b border-gray-200/80 bg-white/95 backdrop-blur dark:border-night-800 dark:bg-night-900/95">
        <div className="mx-auto flex h-12 max-w-[1600px] items-center gap-2.5 px-3 sm:px-4">
          <div className="rounded-lg bg-brand-50 p-1 dark:bg-brand-500/15"><MaharLogo size={24} /></div>
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="truncate text-sm font-bold">Mahar POS Admin</h1>
            <p className="truncate text-[11px] text-gray-500 dark:text-zinc-400">{current.label} · {current.en}</p>
          </div>
          <span className="hidden text-[11px] text-gray-400 dark:text-zinc-500 md:block">
            {data ? `Updated ${fmtDateTime(data.updatedAt)} · 30s auto` : "Loading..."}
          </span>
          <Button variant="secondary" size="sm" onClick={() => load()} disabled={loading}>
            <RefreshCw size={14} className={cn("mr-1.5", loading && "animate-spin")} />
            ပြန်တင်မည်
          </Button>
        </div>
        {/* Phone workflow nav: one swipeable row, grouped in order. */}
        <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden">
          {ALL_TABS.map((t) => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-current={tab === t.key || undefined}
              className={cn("flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition",
                tab === t.key ? "bg-brand-600 text-white dark:bg-brand-500" : "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-300")}>
              <t.icon size={15} />{t.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="mx-auto grid max-w-[1600px] gap-2 px-2 py-2 sm:px-3 lg:grid-cols-[13.5rem_minmax(0,1fr)]">
        {/* Desktop workflow sidebar */}
        <aside className="hidden lg:block">
          <nav aria-label="Admin" className="sticky top-[4.25rem] space-y-4 rounded-xl border border-gray-200/80 bg-white p-2 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none">
            {NAV.map((g) => (
              <div key={g.group}>
                <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-zinc-500">{g.group}</p>
                <div className="space-y-0.5">
                  {g.tabs.map((t) => (
                    <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-current={tab === t.key || undefined}
                      className={cn("flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] font-medium transition",
                        tab === t.key ? "bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900 dark:text-zinc-300 dark:hover:bg-night-800 dark:hover:text-zinc-50")}>
                      <t.icon size={16} className={tab === t.key ? "text-brand-600 dark:text-brand-400" : "text-gray-400 dark:text-zinc-500"} />
                      <span className="min-w-0 flex-1 truncate">{t.label}</span>
                      <span className="shrink-0 text-[10px] font-normal text-gray-400 dark:text-zinc-500">{t.en}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        <div className="min-w-0 space-y-2">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </div>
          )}

          {tab === "overview" && <>
            <section className="grid grid-cols-2 gap-2 xl:grid-cols-3">
              {stats.map((item) => {
                const Icon = item.icon;
                const inner = (
                  <>
                    <span className="absolute inset-y-0 left-0 w-1 bg-brand-500" aria-hidden />
                    <span className="flex items-start justify-between gap-2">
                      <span className="text-[11px] font-semibold leading-snug text-gray-500 dark:text-zinc-400">{item.label}</span>
                      <Icon size={16} className="shrink-0 text-brand-600 dark:text-brand-400" />
                    </span>
                    <span className="mt-1.5 block text-2xl font-bold leading-tight tabular-nums">
                      {data ? data[item.key].toLocaleString() : "-"}
                    </span>
                  </>
                );
                const cls = "relative w-full overflow-hidden rounded-lg border border-gray-200/80 bg-white p-2.5 pl-3 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none";
                if (!item.go) return <div key={item.key} className={cls}>{inner}</div>;
                return (
                  <button key={item.key} type="button" className={cn(cls, "transition hover:border-brand-300 dark:hover:border-brand-500/50")}
                    onClick={() => {
                      if (item.go === "activity") setTab("activity");
                      else { setUserScope(item.go === "users-today" ? "today" : "all"); setUserPage(1); setTab("users"); }
                    }}>
                    {inner}
                  </button>
                );
              })}
            </section>
            <AdminOverview />
          </>}

          {tab === "shops" && <AdminShops />}
          {tab === "payments" && <AdminProPayments />}
          {tab === "email" && <AdminEmail />}
          {tab === "announcement" && <AdminAnnouncement />}
          {tab === "community" && <AdminCommunity />}
          {tab === "ai" && <AdminAiQuestions />}

          {tab === "users" && (
            <AdminSection icon={Users} pad={false}
              title={userScope === "today" ? "ယနေ့ မှတ်ပုံတင်သူများ" : "အသုံးပြုသူများ"}
              hint="အသစ်ဆုံးမှ အရင်ပြထားသည်။ Session ရှိခြင်းသည် အခု online ဖြစ်နေသည်ဟု မဆိုလိုပါ။"
              actions={
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <Segmented value={userScope} ariaLabel="အသုံးပြုသူ အပိုင်းအခြား"
                    options={[{ value: "all", label: "အားလုံး" }, { value: "today", label: "ယနေ့" }]}
                    onChange={(v) => { setUserScope(v); setUserPage(1); }} />
                  <AdminSearch value={query} onChange={(v) => { setQuery(v); setUserPage(1); }} placeholder="Username, ပိုင်ရှင်, ဆိုင် ရှာမည်" className="sm:w-64" />
                </div>
              }>
              {userNote && <div className="border-b border-gray-100 bg-brand-50 px-4 py-2 text-sm text-brand-800 dark:border-night-800 dark:bg-brand-500/10 dark:text-brand-200">{userNote}</div>}
              {visibleUsers.length === 0 && !loading ? (
                <AdminEmpty title="အသုံးပြုသူ မတွေ့ပါ" hint="ရှာထားသော စာလုံး သို့မဟုတ် ယနေ့ အပိုင်းအခြားကို ပြောင်းကြည့်ပါ။" />
              ) : (
                <>
                  {/* Phone: one card per user, actions underneath */}
                  <div className="divide-y divide-gray-100 dark:divide-night-800 md:hidden">
                    {userPaging.rows.map((user) => (
                      <article key={user.id} className="space-y-1 px-2.5 py-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{user.businessName}</p>
                            <p className="truncate text-xs text-gray-500 dark:text-zinc-400">{user.name} · <span className="font-mono font-semibold text-brand-700 dark:text-brand-400">{user.username}</span></p>
                          </div>
                          <AdminPill tone={user.active ? "green" : "red"}>{user.active ? "ဖွင့်ထား" : "ပိတ်ထား"}</AdminPill>
                        </div>
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-zinc-400">
                          <span>Session: {user.hasValidSession ? "ရှိ" : "မရှိ"}</span>
                          <span className="tabular-nums">မှတ်ပုံတင်: {fmtDateTime(user.createdAt)}</span>
                        </p>
                        {user.lastSessionAt && (
                          <p className="text-xs text-gray-500 dark:text-zinc-400">
                            နောက်ဆုံး ဝင်: <span className="tabular-nums">{fmtExact(user.lastSessionAt)}</span>
                            <DeviceCell userAgent={user.lastUserAgent} ip={user.lastIp} />
                          </p>
                        )}
                        {userButtons(user)}
                      </article>
                    ))}
                  </div>
                  {/* Wider screens: compact table */}
                  <div className="hidden md:block">
                    <table className="admin-table">
                      <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-800 dark:bg-night-900/60 dark:text-zinc-400">
                        <tr>
                          <th className="font-medium">ဆိုင်</th>
                          <th className="font-medium">ပိုင်ရှင်</th>
                          <th className="font-medium">Username</th>
                          <th className="font-medium">အကောင့်</th>
                          <th className="font-medium">နောက်ဆုံး Session · Device / IP</th>
                          <th className="font-medium">မှတ်ပုံတင်</th>
                          <th className="font-medium">လုပ်ဆောင်ချက်</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-night-800">
                        {userPaging.rows.map((user) => (
                          <tr key={user.id} className="hover:bg-gray-50/70 dark:hover:bg-night-800/50">
                            <td className="font-medium">{user.businessName}</td>
                            <td>{user.name}</td>
                            <td className="font-mono font-semibold text-brand-700 dark:text-brand-400">{user.username}</td>
                            <td><AdminPill tone={user.active ? "green" : "red"}>{user.active ? "ဖွင့်ထား" : "ပိတ်ထား"}</AdminPill></td>
                            <td>
                              <AdminPill tone={user.hasValidSession ? "brand" : "gray"}>{user.hasValidSession ? "Session ရှိ" : "Session မရှိ"}</AdminPill>
                              {user.lastSessionAt && <span className="mt-0.5 block text-[11px] tabular-nums text-gray-500 dark:text-zinc-400">{fmtExact(user.lastSessionAt)}</span>}
                              <DeviceCell userAgent={user.lastUserAgent} ip={user.lastIp} />
                            </td>
                            <td className="whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(user.createdAt)}</td>
                            <td>{userButtons(user)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <AdminPager page={userPaging.page} pages={userPaging.pages} total={visibleUsers.length} onPage={setUserPage} />
                </>
              )}
            </AdminSection>
          )}

          {tab === "activity" && (
            <AdminSection icon={Activity} pad={false} title="လုပ်ဆောင်ချက် မှတ်တမ်း"
              hint="ဆိုင်အားလုံး၏ နောက်ဆုံး လုပ်ဆောင်ချက် ၅၀၀ ခု။"
              actions={
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <AdminSearch value={activityQuery} onChange={(v) => { setActivityQuery(v); setActivityPage(1); }} placeholder="Username, ဆိုင်, device, IP ရှာမည်" className="sm:w-64" />
                  <div className="w-44">
                    <Select value={activityAction} onChange={(event) => { setActivityAction(event.target.value); setActivityPage(1); }} aria-label="Action">
                      <option value="">Action အားလုံး</option>
                      {activityActions.map((action) => <option key={action} value={action}>{action}</option>)}
                    </Select>
                  </div>
                </div>
              }>
              {visibleActivity.length === 0 && !loading ? (
                <AdminEmpty title="မှတ်တမ်း မတွေ့ပါ" hint="ရှာထားသော စာလုံး သို့မဟုတ် action filter ကို ပြောင်းကြည့်ပါ။" />
              ) : (
                <>
                  <div className="divide-y divide-gray-100 dark:divide-night-800 md:hidden">
                    {activityPaging.rows.map((log) => (
                      <article key={log.id} className="space-y-0.5 px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <AdminPill tone="brand">{log.action}</AdminPill>
                          <span className="text-[11px] tabular-nums text-gray-400 dark:text-zinc-500">{fmtExact(log.createdAt)}</span>
                        </div>
                        <p className="truncate text-sm font-medium">{log.businessName ?? "-"}</p>
                        <p className="truncate text-xs text-gray-500 dark:text-zinc-400">
                          {[log.userDisplayName, log.username, log.module, log.resourceType].filter(Boolean).join(" · ")}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-zinc-400"><DeviceCell userAgent={log.userAgent} ip={log.ip} /></p>
                      </article>
                    ))}
                  </div>
                  <div className="hidden md:block">
                    <table className="admin-table">
                      <thead className="border-b border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-800 dark:bg-night-900/60 dark:text-zinc-400">
                        <tr>
                          <th className="font-medium">အချိန်</th>
                          <th className="font-medium">ဆိုင်</th>
                          <th className="font-medium">အသုံးပြုသူ</th>
                          <th className="font-medium">Username</th>
                          <th className="font-medium">Action</th>
                          <th className="font-medium">Device / Browser / IP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-night-800">
                        {activityPaging.rows.map((log) => (
                          <tr key={log.id} className="hover:bg-gray-50/70 dark:hover:bg-night-800/50">
                            <td className="whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtExact(log.createdAt)}</td>
                            <td className="font-medium">{log.businessName}</td>
                            <td>{log.userDisplayName}</td>
                            <td className="font-mono font-semibold text-brand-700 dark:text-brand-400">{log.username}</td>
                            <td>
                              <AdminPill tone="brand">{log.action}</AdminPill>
                              <span className="mt-0.5 block text-[11px] text-gray-500 dark:text-zinc-400">{[log.module, log.resourceType].filter(Boolean).join(" · ")}</span>
                            </td>
                            <td><DeviceCell userAgent={log.userAgent} ip={log.ip} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <AdminPager page={activityPaging.page} pages={activityPaging.pages} total={visibleActivity.length} onPage={setActivityPage} />
                </>
              )}
            </AdminSection>
          )}

          <p className="pb-2 text-center text-[11px] text-gray-400 dark:text-zinc-500 md:hidden">
            {data ? `Updated ${fmtDateTime(data.updatedAt)} · 30s auto refresh` : "Loading..."}
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => confirmAction && void runUserAction(confirmAction.id, confirmAction.action)}
        title="အတည်ပြုပါ"
        message={confirmAction ? `${confirmAction.label}?` : ""}
        confirmLabel="လုပ်မည်"
        danger={confirmAction?.action === "disable"}
      />

      <Modal open={Boolean(pwFor)} onClose={() => setPwFor(null)} title={`စကားဝှက် အသစ် သတ်မှတ်မည် · ${pwFor?.username ?? ""}`}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-zinc-300">Email မှား/မရှိသော အကောင့်အတွက်ပါ။ စကားဝှက် အသစ်ကို ပိုင်ရှင်ထံ ကိုယ်တိုင် ပေးပါ။ Device အားလုံးမှ ထွက်သွားပြီး စကားဝှက် အသစ်ဖြင့် ချက်ချင်း ဝင်နိုင်ပါမည်။</p>
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input label="စကားဝှက် အသစ် (အနည်းဆုံး ၈ လုံး)" type={pwShown ? "text" : "password"} value={newPw} autoComplete="new-password" onChange={(e) => setNewPw(e.target.value)} />
            </div>
            <Button variant="secondary" onClick={makePassword}>ဖန်တီးမည်</Button>
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-500 dark:text-zinc-400">
            <input type="checkbox" checked={pwShown} onChange={(e) => setPwShown(e.target.checked)} className="h-4 w-4 accent-brand-600" /> စကားဝှက် ပြမည်
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPwFor(null)}>မလုပ်တော့ပါ</Button>
            <Button onClick={setPassword} disabled={newPw.length < 8 || newPw.length > 72 || userBusy === pwFor?.id}>သတ်မှတ်မည်</Button>
          </div>
        </div>
      </Modal>
    </main>
  );
}
