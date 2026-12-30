"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, ReactNode } from "react";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { MaharLogo } from "@/components/MaharLogo";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, Wallet, HandCoins, FileBarChart,
  Users, UserCog, IdCard, Settings, ScrollText, Info, Menu, X, LogOut, HardDrive,
  Receipt, Plus, ShoppingCart, Package, Truck, MessageCircle,
  Wrench, Smartphone, Bot, History, PanelLeftClose, PanelLeftOpen, Store, ArrowLeftRight, ChevronDown, ClipboardList, Award,
} from "lucide-react";
import { api } from "@/lib/client";
import { setShopTimeZone } from "@/lib/format";
import { Modal, ToastProvider, cn, useToast } from "./ui";
import { CLOUD_PRINT_EVENT, setCloudPrintAllowed, type CloudPrintNotice } from "@/lib/cloudPrintSend";
import { PRINT_APP_EVENT, setThirdPartyPrintState, type PrintAppNotice } from "@/lib/thirdPartyPrintSend";
import { PwaInstall } from "./PwaInstall";
import { SoundToggle } from "./SoundToggle";
import { ThemeToggle } from "./ThemeToggle";
import { LanguageSwitch, useAccountLanguage, useShowCurrency } from "./LanguageProvider";
import { BUSINESS_CATEGORY_LABELS, isPhoneShop, type BusinessCategory, type FeatureKey, type FeatureVisibility, type ModuleMode } from "@/lib/modules";
import { isShopOwner } from "@/lib/permissions";
import { NEW_EVENT } from "@/lib/useNewModal";
import { TopBarActions, TopBarTitle } from "./PageHeader";
import { PlanBanner } from "./PlanBanner";
import { PaidBadge } from "./PaidBadge";
import { clearOfflineCaches, getNetMode, offlineReadyAt, prepareOffline, tellServiceWorker } from "@/lib/netMode";
import { OFFLINE_EXTRA_URLS, posDataUrls } from "@/lib/posData";
import { listRepairOps, syncRepairs, topUpNumbers } from "@/lib/offlineRepairs";
import { isDeviceShop, refreshDeviceApp } from "@/lib/device";
import { DeviceBackupReminder } from "./DeviceBackupReminder";
import { turnPushOff } from "@/lib/pushClient";
import type { PartnerShopSettings } from "@/lib/partnerShopSettings";

/** Parts that need a server, hidden in a shop kept on this device only. */
const DEVICE_OFF: FeatureKey[] = ["onlineShop", "telegram", "users"];
import { listQueued, syncQueued } from "@/lib/offlineSales";

/** "khun myint aung" as both name and username: one line in the profile, not two. */
const sameIdentity = (a?: string | null, b?: string | null) => {
  const norm = (v?: string | null) => (v ?? "").trim().replace(/^@/, "").replace(/\s+/g, " ").toLowerCase();
  return norm(a) !== "" && norm(a) === norm(b);
};

interface Me {
  pawnEnabled?: boolean;
  /** Non-owner login linked to a staff record: My Salary shows their own pay. */
  myPayroll?: boolean;
  partnerShops?: PartnerShopSettings;
  user: {
    id: string; name: string; username: string; roleName: string;
    permissions: string[]; allBranches: boolean; branchIds: string[];
  };
  business: { name: string; phone: string | null; address: string | null; city?: string | null; currency: string; timezone?: string; logoUrl: string | null } | null;
  branches: { id: string; name: string; code: string }[];
  modules: {
    mode: ModuleMode;
    miniMartEnabled: boolean;
    walletsEnabled: boolean;
    features: FeatureVisibility;
    /** The business category picked at sign-up (MINI_MART, MOBILE_SHOP, …) or CUSTOM. */
    category: string;
  };
  edition: "FULL" | "PLAY";
  /** Freemium: Pro while proUntil is in the future (a paid period or the free trial). */
  plan?: {
    plan: "FREE" | "PRO"; paid?: boolean; proUntil: string | null; daysLeft: number; priceMMK: number;
    tier: "PRO" | "FULL"; tierPriceMMK: Record<"PRO" | "FULL", number>; termSavingMMK: Record<string, number>;
    tierPriceTHB: Record<"PRO" | "FULL", number>; termSavingTHB: Record<string, number>;
    pay: {
      name: string; phone: string; method: string; note: string; kbzPayload: string;
      promptPay: { name: string; payload: string };
    };
  };
  /** This shop's phones send slips to its counter printer (lib/cloudPrint.ts). */
  cloudPrint?: boolean;
  /** Print app for phones (lib/thirdPartyPrint.ts). Any shop can turn it on. */
  thirdPartyPrint?: { enabled?: boolean; app?: string };
}

/** The outcome of a slip a phone sent to the counter printer, as a toast. */
function CloudPrintNotices() {
  const { push } = useToast();
  useEffect(() => {
    const onNotice = (e: Event) => {
      const { ok, message } = (e as CustomEvent<CloudPrintNotice>).detail;
      push(message, ok ? "success" : "error");
    };
    const onPrintApp = (e: Event) => {
      const { ok, message } = (e as CustomEvent<PrintAppNotice>).detail;
      push(message, ok ? "success" : "error");
    };
    window.addEventListener(CLOUD_PRINT_EVENT, onNotice);
    window.addEventListener(PRINT_APP_EVENT, onPrintApp);
    return () => {
      window.removeEventListener(CLOUD_PRINT_EVENT, onNotice);
      window.removeEventListener(PRINT_APP_EVENT, onPrintApp);
    };
  }, [push]);
  return null;
}

const AuthCtx = createContext<{
  me: Me | null;
  hasPerm: (p: string) => boolean;
  branches: Me["branches"];
  defaultBranchId: string;
  miniMartEnabled: boolean;
  walletsEnabled: boolean;
  moduleMode: ModuleMode;
  featureEnabled: (feature: FeatureKey) => boolean;
  /** Phone names, brands, IMEIs and warranties apply (not in a mini mart). */
  phoneShop: boolean;
  playEdition: boolean;
  refreshAuth: () => Promise<void>;
}>({
  me: null,
  hasPerm: () => false,
  branches: [],
  defaultBranchId: "",
  miniMartEnabled: false,
  walletsEnabled: true,
  moduleMode: "WALLET_ONLY",
  featureEnabled: () => false,
  phoneShop: false,
  playEdition: false,
  refreshAuth: async () => {},
});

export function useAuth() {
  return useContext(AuthCtx);
}

/** The shop's main currency (MMK, USD or THB): totals, the till and the dashboard count in it. */
export function useCurrency(): string {
  return useContext(AuthCtx).me?.business?.currency ?? "MMK";
}

/** What "+" creates, per section. A section is listed only if it has something to create:
 *  on Reports or Audit there is nothing to add, and the button is hidden rather than
 *  sending the user somewhere unrelated. POS is left out because that page is itself the
 *  new-sale screen.
 *
 *  Each entry names the permission to create, which is not always the permission to view
 *  the section — being able to read wallets does not mean being able to open one. */
const CREATE_ACTIONS: { section: string; perm: string; feature?: FeatureKey; label: string }[] = [
  { section: "/purchases", perm: "purchase.create", feature: "purchases", label: "New purchase" },
  { section: "/items", perm: "item.manage", feature: "items", label: "New item" },
  { section: "/repairs", perm: "repair.create", feature: "repair", label: "Take in a device" },
  { section: "/billers", perm: "biller.manage", feature: "biller", label: "New biller" },
  { section: "/wallets", perm: "wallet.create", feature: "wallets", label: "New wallet" },
  { section: "/credit", perm: "credit.create", feature: "credit", label: "New credit record" },
  { section: "/income-expense", perm: "income_expense.create", feature: "incomeExpense", label: "New income or expense" },
  { section: "/customers", perm: "customer.manage", feature: "customers", label: "New customer" },
  { section: "/users", perm: "users.manage", feature: "users", label: "New user" },
];

interface NavTab {
  href: string; label: string; icon: typeof LayoutDashboard; perm: string; feature: FeatureKey;
  /** A shared page is reachable when either independently gated service is allowed. */
  alternativeAccess?: { perm: string; feature: FeatureKey };
  /** Compatible URLs belonging to this page, not additional sidebar entries. */
  activePaths?: string[];
}

/** Wallets and Money Service share one sidebar group. Money Service contains customer
 *  transfers/cash-outs and owner withdrawals, each with its own permission and module
 *  switch. The compatible Withdraw URL stays reachable, but never gets its own menu. */
const WALLET_TABS: NavTab[] = [
  { href: "/wallets", label: "Wallets", icon: Wallet, perm: "wallet.view", feature: "wallets" },
  // Customers' KBZPay / Wave transfers and cash-outs, with the shop's fee.
  // Owner withdrawal is no longer offered in the menu or on this page (the shop removed it).
  { href: "/money-service", label: "Transfer & Cash-out", icon: ArrowLeftRight, perm: "wallet.transfer", feature: "transfers" },
];

// Removing a menu entry must not remove its direct URL's module guard.
const COMPAT_WALLET_PAGES: { href: string; feature: FeatureKey }[] = [
  { href: "/withdraw", feature: "withdraw" },
];

function navPathActive(item: { href: string; activePaths?: string[] }, pathname: string) {
  return [item.href, ...(item.activePaths ?? [])].some((path) =>
    path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`)
  );
}

interface NavItem {
  href: string;
  label: string;
  /** Bottom-bar label, when the first word of the full label would be ambiguous. */
  short?: string;
  icon: typeof LayoutDashboard;
  perm: string | null;
  feature?: FeatureKey;
  /** Pages grouped under this entry; it shows when any of them is allowed. */
  tabs?: NavTab[];
  /** The sidebar heading it sits under. */
  section: NavSection;
  /** Shown indented under this entry (its href) in the sidebar, which can fold it away. */
  parent?: string;
  /** Pages of its own listed under it in the sidebar (the page also has them as tabs). */
  subs?: NavTab[];
  /** The sidebar name of the group it heads, when it has pages under it ("Sales", "Stock"). */
  group?: string;
}

type NavSection = "Workspace" | "Money" | "Online" | "Setup";
const SECTIONS: NavSection[] = ["Workspace", "Money", "Online", "Setup"];

/** Repair Jobs' own pages, listed under it in the sidebar. */
const REPAIR_SUBS: NavTab[] = [
  { href: "/repairs", label: "Repair Jobs", icon: Wrench, perm: "repair.view", feature: "repair" },
  { href: "/repairs/orders", label: "Order list", icon: ClipboardList, perm: "repair.view", feature: "repair" },
  { href: "/repairs/technicians", label: "Technicians", icon: Award, perm: "repair.view", feature: "repair" },
];

// The order here is the order of the phone's bottom bar (its first four) too.
const NAV: NavItem[] = [
  { href: "/", label: "Dashboard", short: "Home", icon: LayoutDashboard, perm: "dashboard.view", section: "Workspace" },
  { href: "/pos", label: "Sales & POS", short: "Sale", icon: ShoppingCart, perm: "sale.create", feature: "pos", section: "Workspace", group: "Sales" },
  { href: "/sales", label: "Sale History", short: "History", icon: History, perm: "sale.view", feature: "pos", section: "Workspace", parent: "/pos" },
  { href: "/repairs", label: "Repair Jobs", short: "Repairs", icon: Wrench, perm: "repair.view", feature: "repair", section: "Workspace", subs: REPAIR_SUBS, group: "Repairs" },
  { href: "/items", label: "Items", icon: Package, perm: "item.view", feature: "items", section: "Workspace", group: "Stock" },
  { href: "/items/pawns", label: "Pawn items", icon: HandCoins, perm: "pawn.manage", feature: "items", section: "Workspace", parent: "/items" },
  { href: "/purchases", label: "Purchases", icon: Truck, perm: "purchase.view", feature: "purchases", section: "Workspace", parent: "/items" },
  { href: "/customers", label: "Customers", icon: Users, perm: "customer.view", feature: "customers", section: "Workspace", group: "Customers" },
  { href: "/credit", label: "Credit & Payable", icon: HandCoins, perm: "credit.view", feature: "credit", section: "Workspace", parent: "/customers" },
  { href: "/wallets", label: "Wallets", icon: Wallet, perm: null, tabs: WALLET_TABS, section: "Money" },
  { href: "/income-expense", label: "Other income & expense", icon: Receipt, perm: "income_expense.view", feature: "incomeExpense", section: "Money" },
  { href: "/billers", label: "Top-up Billers", icon: Smartphone, perm: "biller.view", feature: "biller", section: "Money" },
  { href: "/reports", label: "Reports", icon: FileBarChart, perm: "report.view", feature: "reports", section: "Money" },
  // Running the online shop (its orders, prices and photos), not just seeing the items in it.
  { href: "/online-shop", label: "Online Shop", icon: Store, perm: "item.manage", feature: "onlineShop", section: "Online" },
  { href: "/telegram", label: "Telegram", icon: MessageCircle, perm: null, feature: "telegram", section: "Online" },
  { href: "/staff", label: "Staff Management", short: "Staff", icon: IdCard, perm: "staff.manage", feature: "staff", section: "Setup" },
  // A staff member's own salary, absent days and deposit balance (linked login only).
  { href: "/my-payroll", label: "My Salary", icon: HandCoins, perm: null, feature: "staff", section: "Workspace" },
  { href: "/users", label: "Users & Roles", icon: UserCog, perm: "users.manage", feature: "users", section: "Setup" },
  { href: "/settings", label: "Settings", icon: Settings, perm: "settings.manage", section: "Setup" },
  { href: "/mcp", label: "MCP Server", icon: Bot, perm: "settings.manage", section: "Setup", parent: "/settings" },
  { href: "/audit", label: "Audit Logs", icon: ScrollText, perm: "audit.view", feature: "audit", section: "Setup" },
  { href: "/about", label: "About Us", icon: Info, perm: null, feature: "about", section: "Setup" },
];

/** Pages that want the whole width (the till, the repair list): the
 *  sidebar starts folded there and comes back with the menu button. */
const FOLDED_SIDEBAR = ["/pos", "/repairs"];

export function AppShell({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  useShowCurrency(me?.business?.currency ?? "MMK");
  useAccountLanguage(me?.user.id, me?.business?.currency);
  const [loading, setLoading] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  // Sidebar groups opened or closed by hand (by label); otherwise a group is open while
  // one of its pages is the one shown.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // The desktop sidebar folds away on the pages that want the width (FOLDED_SIDEBAR)
  // and stays open elsewhere. The header button overrides that for the page you are on.
  const [sidebarPref, setSidebarPref] = useState<{ path: string; hidden: boolean } | null>(null);
  // Where a page's <PageHeader> puts its name (a callback ref, set once mounted).
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const pathname = usePathname();
  const sidebarHidden = sidebarPref?.path === pathname ? sidebarPref.hidden : FOLDED_SIDEBAR.some((p) => pathname.startsWith(p));
  const router = useRouter();

  const refreshAuth = useCallback(async () => {
    const next = await api<Me>("/api/v1/auth/me");
    setShopTimeZone(next.business?.timezone);
    setMe(next);
  }, []);

  // A shop kept on this device only (no account): its engine answers, no one signs in or out.
  const [deviceShop] = useState(() => typeof window !== "undefined" && isDeviceShop());
  const [deviceError, setDeviceError] = useState("");

  useEffect(() => {
    api<Me>("/api/v1/auth/me")
      // Before the first screen is drawn, so every time on it is in the shop's own zone.
      .then((next) => { setShopTimeZone(next.business?.timezone); setMe(next); })
      .catch((error) => {
        if (isDeviceShop()) setDeviceError(error instanceof Error ? error.message : String(error));
        else router.push("/login");
      })
      .finally(() => setLoading(false));
  }, [router]);

  // A device shop brings its kept app up to date when there is internet and a new version.
  useEffect(() => {
    if (!deviceShop || !navigator.onLine) return;
    const timer = window.setTimeout(() => { refreshDeviceApp().catch(() => {}); }, 8000);
    return () => window.clearTimeout(timer);
  }, [deviceShop]);

  async function logout() {
    // This device's pop-ups were the person's: they stop with signing out.
    await turnPushOff().catch(() => {});
    await api("/api/v1/auth/logout", { method: "POST" });
    // The kept screens and data are this shop's; the next person to sign in starts clean.
    // Sales kept on the device stay, under this user, until they sign in again.
    await clearOfflineCaches();
    router.push("/login");
  }

  // In sync mode, sales kept on the device while the internet was gone are sent by
  // themselves: when it comes back, on opening the app, and once a minute.
  const userId = me?.user.id;
  const branchId = me?.branches[0]?.id ?? "";
  useEffect(() => {
    if (!userId || deviceShop) return;
    tellServiceWorker();
    const run = () => {
      if (getNetMode() !== "sync" || !navigator.onLine) return;
      // Sales first, then repairs: each queue keeps its own order.
      const sales: Promise<unknown> = listQueued(userId).some((s) => s.status === "pending") ? syncQueued(userId).catch(() => {}) : Promise.resolve();
      sales.then(async () => { if (listRepairOps(userId).some((o) => o.status === "pending")) await syncRepairs(userId); else await topUpNumbers(userId); }).catch(() => {});
    };
    run();
    // Not online only: keep the till's offline copy current by itself (a new version of the
    // app or new prices), so it works without the internet even if Get ready was never
    // pressed again. At most every 10 minutes.
    const refresh = window.setTimeout(() => {
      const readyAt = offlineReadyAt();
      if (getNetMode() === "online" || !navigator.onLine || (readyAt && Date.now() - readyAt < 10 * 60_000)) return;
      prepareOffline(Object.values(posDataUrls(branchId)), OFFLINE_EXTRA_URLS).catch(() => {});
    }, 5000);
    window.addEventListener("online", run);
    const timer = window.setInterval(run, 60_000);
    return () => {
      window.removeEventListener("online", run);
      window.clearInterval(timer);
      window.clearTimeout(refresh);
    };
  }, [userId, branchId, deviceShop]);

  const miniMartEnabled = me?.modules.miniMartEnabled ?? false;
  const walletsEnabled = me?.modules.walletsEnabled ?? true;
  const playEdition = me?.edition === "PLAY";
  const featureEnabled = useCallback(
    (feature: FeatureKey) => (me?.modules.features[feature] ?? false) && !(deviceShop && DEVICE_OFF.includes(feature)),
    [me, deviceShop]
  );
  const hasPerm = useCallback((perm: string) => me?.user.permissions.includes(perm) ?? false, [me]);
  const authValue = useMemo(() => ({
    me,
    hasPerm,
    branches: me?.branches ?? [],
    defaultBranchId: me?.branches[0]?.id ?? "",
    miniMartEnabled,
    walletsEnabled,
    moduleMode: me?.modules.mode ?? "WALLET_ONLY" as const,
    featureEnabled,
    phoneShop: me ? isPhoneShop(me.modules) : false,
    playEdition,
    refreshAuth,
  }), [me, hasPerm, miniMartEnabled, walletsEnabled, featureEnabled, playEdition, refreshAuth]);
  const blockedModulePath = [...NAV, ...WALLET_TABS, ...COMPAT_WALLET_PAGES].some(
    (item) => {
      const alternative = "alternativeAccess" in item ? item.alternativeAccess : undefined;
      const alternativeFeature = alternative && typeof alternative === "object" && "feature" in alternative
        ? alternative.feature as FeatureKey
        : undefined;
      return Boolean(item.feature &&
        (pathname === item.href || pathname.startsWith(`${item.href}/`)) &&
        !featureEnabled(item.feature) &&
        !(alternativeFeature && featureEnabled(alternativeFeature)));
    }
  );

  useEffect(() => {
    if (me && blockedModulePath) router.replace("/");
  }, [blockedModulePath, me, router]);

  useEffect(() => {
    setCloudPrintAllowed(me?.cloudPrint ?? false);
    setThirdPartyPrintState(me?.thirdPartyPrint);
  }, [me]);

  if (deviceError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="font-medium">{"The shop on this device could not open."}</p>
        <p className="max-w-sm text-sm text-gray-500 dark:text-zinc-400">{deviceError}</p>
        <button type="button" onClick={() => window.location.reload()} className="inline-flex h-10 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">{"Try again"}</button>
      </div>
    );
  }

  if (loading || !me) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-brand-600 dark:border-night-700 dark:border-t-brand-500" />
      </div>
    );
  }

  const tabAllowed = (t: NavTab) => (hasPerm(t.perm) && featureEnabled(t.feature)) ||
    Boolean(t.alternativeAccess && hasPerm(t.alternativeAccess.perm) && featureEnabled(t.alternativeAccess.feature));
  const visibleNav = NAV.flatMap((n): NavItem[] => {
    if (n.href === "/items/pawns" && (!me.pawnEnabled || deviceShop || !hasPerm("item.view"))) return [];
    if (n.href === "/mcp" && deviceShop) return [];
    if (n.href === "/my-payroll" && (!me.myPayroll || isShopOwner(me.user))) return [];
    if (n.tabs) {
      // A group lands on its first page this user may open, and is hidden if there is none.
      const open = n.tabs.filter(tabAllowed);
      return open.length ? [{ ...n, href: open[0].href, tabs: open }] : [];
    }
    return (!n.perm || hasPerm(n.perm)) && (!n.feature || featureEnabled(n.feature)) ? [n] : [];
  });
  const isActive = (n: NavItem) =>
    (n.tabs ?? [n]).some((t) => navPathActive(t, pathname));
  // The tab bar for the group the current page belongs to, when it has more than one page.
  const groupTabs = visibleNav.find((n) => n.tabs && isActive(n))?.tabs;
  const mobileNav = visibleNav.filter((item) => item.href !== "/items/pawns").slice(0, 4);
  // The menu name of the page, for the top bar until (or unless) the page names itself.
  // The page a user starts on: the Dashboard, or for someone without it (a technician) the
  // first page they may open. The language, sound and theme switches sit in its top bar.
  const homeHref = hasPerm("dashboard.view") ? "/" : visibleNav[0]?.href ?? "/";
  const pageName = groupTabs?.find((t) => navPathActive(t, pathname))?.label ?? visibleNav.find(isActive)?.label ?? "";

  // "+" creates for whatever section is open, so it is only shown where that means
  // something and the user is allowed to do it.
  // The order list under Repairs adds from its own box, and "+" there would cover its button.
  const matchedCreate = pathname.startsWith("/repairs/orders") || pathname.startsWith("/repairs/partners") ? undefined : CREATE_ACTIONS.find(
    (action) => pathname === action.section || pathname.startsWith(`${action.section}/`)
  );
  const createAction =
    matchedCreate &&
    hasPerm(matchedCreate.perm) &&
    (!matchedCreate.feature || featureEnabled(matchedCreate.feature))
      ? matchedCreate
      : null;

  // Sidebar: headings (Workspace, Money…), each entry with its sub-pages under it. Tapping
  // the entry opens them (and goes to its page); tapping it again on its page closes them.
  // An entry whose parent this user cannot open stands on its own.
  const shownHrefs = new Set(NAV.filter((n) => visibleNav.some((v) => v.label === n.label)).map((n) => n.href));
  type Sub = { href: string; label: string; icon: typeof LayoutDashboard; activePaths?: string[] };
  const subsOf = (n: NavItem): Sub[] => {
    const own = NAV.find((x) => x.label === n.label);
    const partnerPreview = n.href === "/repairs" &&
      me.partnerShops?.enabled && !deviceShop && isPhoneShop(me.modules);
    return [
      ...(own?.subs ?? []).filter(tabAllowed),
      ...(partnerPreview ? [{ href: "/repairs/partners", label: "Partner Shops", icon: Store }] : []),
      ...(n.tabs && n.tabs.length > 1 ? n.tabs : []),
      ...visibleNav.filter((x) => x.parent && x.parent === own?.href),
    ];
  };
  // A page's own entry is lit only on that exact page; one under it lights for its sub-pages.
  const subActive = (k: Sub, group: NavItem) =>
    k.activePaths?.some((path) => pathname === path || pathname.startsWith(`${path}/`)) ||
    (k.href === group.href || k.href === "/repairs" || k.href === "/wallets" ? pathname === k.href : navPathActive(k, pathname));
  const linkClass = (active: boolean, sub: boolean) => cn(
    "flex items-center gap-2.5 rounded-lg leading-snug [&>svg]:shrink-0",
    sub ? "min-h-8 px-3 py-1 text-[13px]" : "min-h-9 px-3 py-1.5 text-sm font-medium",
    active
      ? "bg-brand-50 text-brand-700 shadow-[inset_3px_0_0_var(--color-brand-500)] [&>svg]:text-brand-600 dark:bg-brand-500/15 dark:text-brand-200 dark:shadow-[inset_3px_0_0_var(--color-brand-400)] dark:[&>svg]:text-brand-300"
      : sub ? "text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-zinc-400 dark:hover:bg-white/[0.04] dark:hover:text-zinc-50" : "text-gray-700 hover:bg-gray-100 hover:text-gray-900 dark:text-zinc-300 dark:hover:bg-white/[0.04] dark:hover:text-zinc-50"
  );
  const navLink = (n: NavItem) => {
    const extra = subsOf(n);
    if (extra.length === 0) {
      return (
        <Link key={n.label} href={n.href} onClick={() => setDrawer(false)} className={linkClass(isActive(n), false)}>
          <n.icon size={17} />
          {n.label}
        </Link>
      );
    }
    // A group: its name only opens and closes it; its pages, the entry's own first, sit under it.
    const own = NAV.find((x) => x.label === n.label);
    const kids: Sub[] = [{ href: n.href, label: n.label, icon: n.icon }, ...extra].filter((k, i, all) => all.findIndex((x) => x.href === k.href) === i);
    const inGroup = kids.some((k) => subActive(k, n));
    const open = openGroups[n.label] ?? inGroup;
    return (
      <div key={n.label}>
        <button
          type="button"
          onClick={() => setOpenGroups((g) => ({ ...g, [n.label]: !open }))}
          aria-expanded={open}
          className={cn(linkClass(false, false), "w-full text-left", inGroup && !open && "text-brand-700 dark:text-zinc-50")}
        >
          <n.icon size={17} className={inGroup ? "text-brand-600 dark:text-brand-300" : undefined} />
          <span className="flex-1">{own?.group ?? n.label}</span>
          <ChevronDown size={14} className={cn("text-gray-400 transition-transform dark:text-zinc-500", open && "rotate-180")} />
        </button>
        {open && (
          <div className="mt-0.5 space-y-0.5 pl-7">
            {kids.map((k) => (
              <Link key={k.href} href={k.href} onClick={() => setDrawer(false)} className={linkClass(subActive(k, n), true)}>
                <k.icon size={15} />
                {k.label}
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  };
  const sidebar = (
    <nav className="flex flex-col gap-0.5 p-3">
      {SECTIONS.map((section) => {
        const top = visibleNav.filter((n) => n.section === section && !(n.parent && shownHrefs.has(n.parent)));
        if (top.length === 0) return null;
        return (
          <div key={section} className="mb-2">
            <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-gray-400 dark:text-zinc-400">{section}</p>
            {top.map((n) => navLink(n))}
          </div>
        );
      })}
    </nav>
  );

  // No sign-out in the sidebar (Mahar asked for it removed); it lives in the
  // header. Sound/theme stay here on a phone, and device shops keep their label.
  const sidebarFooter = (
    <div className="relative z-10 shrink-0 space-y-1.5 border-t border-gray-200 bg-white p-2.5 dark:border-night-750 dark:bg-night-900">
      {deviceShop ? (
        <p className="flex h-8 items-center gap-1.5 px-1 text-xs text-gray-500 dark:text-zinc-400">
          <HardDrive size={14} />{"This device only"}
        </p>
      ) : me.plan && (
        <Link
          href="/settings#shop"
          onClick={() => setDrawer(false)}
          className="flex min-h-9 items-center gap-1.5 rounded-lg bg-brand-50/70 px-2.5 py-1.5 text-xs font-medium text-brand-800 transition hover:bg-brand-50 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/15"
        >
          <span className="truncate whitespace-nowrap">Mahar POS</span>
          <PaidBadge plan={me.plan} />
          {me.plan.plan !== "PRO" && <span className="shrink-0 whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600 dark:bg-night-800 dark:text-zinc-300">Free</span>}
          <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">
            {me.plan.plan === "PRO" ? `${me.plan.daysLeft} day${me.plan.daysLeft === 1 ? "" : "s"} left` : "Upgrade"}
          </span>
        </Link>
      )}
      <div className="flex items-center gap-1">
        <LanguageSwitch />
        <span className="ml-auto flex shrink-0 items-center">
          <SoundToggle />
          <ThemeToggle />
        </span>
      </div>
    </div>
  );

  const sidebarBrand = (
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="relative mt-1.5 flex aspect-square shrink-0 items-center justify-center overflow-visible rounded-lg bg-white p-1 leading-none ring-2 ring-brand-500/40 dark:ring-brand-500/50">
        <MaharLogo size={24} alt="Mahar POS" />
      </div>
      <div className="min-w-0">
        <div className="truncate font-bold leading-tight">Mahar <span className="text-brand-600 dark:text-brand-400">Mini POS</span></div>
        {!deviceShop && me.user.username && (
          <button
            type="button"
            onClick={() => { setDrawer(false); setProfileOpen(true); }}
            aria-label="Business profile"
            title="Business profile"
            className="-ml-1 flex max-w-full items-center gap-0.5 truncate rounded px-1 py-0.5 text-left text-[11px] font-medium leading-tight text-gray-500 hover:bg-gray-100 hover:text-brand-700 dark:text-zinc-400 dark:hover:bg-white/[0.04] dark:hover:text-brand-300"
          >
            <span className="truncate">@{me.user.username}</span>
            <PaidBadge plan={me.plan} iconOnly />
            <ChevronDown size={11} className="shrink-0" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <AuthCtx.Provider value={authValue}>
      <ToastProvider>
        <CloudPrintNotices />
        <div className="flex min-h-screen">
          {/* Desktop sidebar */}
          {/* Pinned to the screen and scrolled on its own, so the last items (Settings,
              Telegram) are reachable however many menu items a shop has turned on. */}
          <aside className={cn("no-print sticky top-0 hidden h-dvh max-h-dvh w-60 shrink-0 flex-col self-start overflow-hidden border-r border-gray-200 bg-white text-gray-900 dark:border-night-750 dark:bg-night-900 dark:text-zinc-100", !sidebarHidden && "lg:flex")}>
            <div className="shrink-0 border-b border-gray-200 p-4 dark:border-night-750">{sidebarBrand}</div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{sidebar}</div>
            {sidebarFooter}
          </aside>

          {/* Mobile drawer */}
          {drawer && (
            <div className="fixed inset-0 z-40 bg-black/50 dark:bg-black/70 lg:hidden" onClick={() => setDrawer(false)}>
              <aside className="absolute inset-y-0 left-0 flex h-full max-h-full w-[min(18rem,88vw)] flex-col overflow-hidden bg-white pb-[env(safe-area-inset-bottom)] text-gray-900 dark:bg-night-900 dark:text-zinc-100" onClick={(e) => e.stopPropagation()}>
                <div className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 bg-white p-3 pt-[max(0.75rem,env(safe-area-inset-top))] dark:border-night-750 dark:bg-night-900">
                  {sidebarBrand}
                  <button type="button" aria-label="Close menu" title="Close menu" onClick={() => setDrawer(false)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-100 dark:border-night-700 dark:text-zinc-100 dark:hover:bg-night-800"><X size={18} /></button>
                </div>
                {/* Someone without the Dashboard (a technician) has no top bar with these on a
                    phone, so they sit at the top of the menu instead. */}
                {homeHref !== "/" && (
                  <div className="flex items-center gap-1 border-b border-gray-200 bg-white dark:border-night-750 px-3 py-2 text-gray-900 dark:bg-night-900 dark:text-zinc-100">
                    <LanguageSwitch className="mr-1" />
                    <SoundToggle />
                    <ThemeToggle />
                  </div>
                )}
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{sidebar}</div>
                {sidebarFooter}
              </aside>
            </div>
          )}

          <div className="flex min-w-0 flex-1 flex-col">
            {/* Top bar */}
            <header className="no-print relative z-30 flex min-h-11 items-center justify-between gap-1.5 overflow-hidden border-b border-gray-200 bg-white/90 px-2 py-1 backdrop-blur dark:border-night-750 dark:bg-night-900/90 sm:gap-2 sm:px-4">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3">
                <button type="button" aria-label="Open menu" className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-100 dark:border-night-700 dark:text-zinc-100 dark:hover:bg-night-800 lg:hidden" onClick={() => setDrawer(true)}>
                  <Menu size={20} />
                </button>
                <button
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100 dark:border-night-700 dark:text-zinc-200 dark:hover:bg-night-800 lg:inline-flex"
                  onClick={() => setSidebarPref({ path: pathname, hidden: !sidebarHidden })}
                  title={sidebarHidden ? "Show menu" : "Hide menu"}
                  aria-label={sidebarHidden ? "Show menu" : "Hide menu"}
                >
                  {sidebarHidden ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
                </button>
                {/* The page's name. A page with a <PageHeader> puts its own here (a
                    customer's name, say), and the menu name steps aside for it. */}
                <div ref={setTitleSlot} className={cn("flex min-w-0 items-center [&:has(.page-title)>.menu-title]:hidden", pathname === homeHref && "hidden min-[520px]:flex")}>
                  <span className="menu-title truncate text-base font-bold leading-tight text-gray-900 dark:text-zinc-100">{pageName}</span>
                </div>
              </div>
              {/* Language, sound, theme and sign out live on the first page only; other pages
                  keep the bar for their name. A first page
                  other than the Dashboard (Repairs, with its tabs) needs the bar on a phone,
                  so there they show on a wide screen only. */}
              <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-1.5">
                <div ref={setActionsSlot} className="flex min-w-0 max-w-full items-center" />
              {pathname === homeHref && (
              <div className={cn("shrink-0 items-center gap-1", homeHref === "/" ? "flex" : "hidden lg:flex")}>
                <LanguageSwitch compactOnMobile className="mr-0.5 sm:mr-1" />
                <span className="hidden items-center gap-1 sm:flex">
                  <PwaInstall compact />
                  <SoundToggle />
                  <ThemeToggle />
                </span>
                {!deviceShop && (
                  <button
                    type="button"
                    onClick={logout}
                    aria-label="Sign out"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:border-night-700 dark:text-zinc-300 dark:hover:bg-night-800 dark:hover:text-zinc-50"
                    title="Sign out"
                  >
                    <LogOut size={18} />
                  </button>
                )}
              </div>
              )}
              </div>
            </header>

            <main className="min-w-0 flex-1 px-3 pb-24 pt-2 sm:px-4 sm:pt-2.5 lg:pb-6">
              {blockedModulePath ? (
                <div className="flex min-h-40 items-center justify-center">
                  <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-brand-600 dark:border-night-700 dark:border-t-brand-500" />
                </div>
              ) : (
                <>
                  <div className="mx-auto max-w-6xl"><AnnouncementBanner /></div>
                  {deviceShop && pathname === "/" && <div className="mx-auto max-w-6xl"><DeviceBackupReminder /></div>}
                  {groupTabs && groupTabs.length > 1 && (
                    <div className="no-print mx-auto mb-2.5 flex w-fit max-w-full gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1 dark:bg-night-850">
                      {groupTabs.map((t) => {
                        const on = navPathActive(t, pathname);
                        return (
                          <Link
                            key={t.href}
                            href={t.href}
                            className={cn(
                              "flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-medium [&>svg]:shrink-0",
                              on ? "bg-brand-600 text-white shadow-sm shadow-brand-600/20 dark:bg-brand-500/15 dark:text-brand-200 dark:shadow-none" : "text-gray-600 hover:text-gray-900 dark:text-zinc-400 dark:hover:text-zinc-50"
                            )}
                          >
                            <t.icon size={16} />{t.label}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                  <PlanBanner plan={me?.plan} />
                  <TopBarTitle.Provider value={titleSlot}><TopBarActions.Provider value={actionsSlot}>{children}</TopBarActions.Provider></TopBarTitle.Provider>
                </>
              )}
            </main>

            {/* Mobile bottom nav */}
            <nav className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-night-750 dark:bg-night-900 lg:hidden">
              {mobileNav.map((n) => {
                const active = isActive(n);
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={cn(
                      "relative flex min-w-0 flex-1 flex-col items-center gap-0.5 px-0.5 pb-1.5 pt-2 text-[10px] font-medium leading-tight",
                      active ? "text-brand-600 dark:text-brand-300" : "text-gray-500 dark:text-zinc-400"
                    )}
                  >
                    {active && <span aria-hidden className="absolute top-0 h-[3px] w-8 rounded-b-full bg-brand-500 dark:bg-brand-400" />}
                    <n.icon size={20} />
                    <span className="max-w-full truncate">{("short" in n && n.short) || n.label.split(" ")[0]}</span>
                  </Link>
                );
              })}
            </nav>

            {/* Floating create button (mobile) — acts on the section being viewed */}
            {createAction && (
              /* Still a link, so tapping "+" from another section navigates there and the
                 form opens on arrival. The event covers the other half: on the page it
                 already creates for, nothing remounts and the URL alone opened nothing. */
              <Link
                href={`${createAction.section}?new=1`}
                onClick={() => window.dispatchEvent(new Event(NEW_EVENT))}
                className="no-print fixed bottom-[calc(8.75rem+env(safe-area-inset-bottom))] right-4 z-30 grid h-11 w-11 place-items-center rounded-full bg-brand-600 text-white shadow-lg shadow-brand-600/30 ring-4 ring-white active:scale-95 dark:ring-night-950 lg:hidden"
                title={createAction.label}
                aria-label={createAction.label}
              >
                <Plus size={22} />
              </Link>
            )}
          </div>

          <Modal open={profileOpen} onClose={() => setProfileOpen(false)} title="Business profile" compact>
            <div className="flex items-center gap-3 pb-3">
              {me.business?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={me.business.logoUrl} alt="" className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain ring-1 ring-gray-200 dark:ring-night-700" />
              ) : (
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white ring-2 ring-brand-500/40"><MaharLogo size={28} alt="Mahar POS" /></span>
              )}
              <div className="min-w-0">
                <p className="flex min-w-0 items-center gap-1.5 text-base font-bold leading-tight text-gray-900 dark:text-zinc-50">
                  <span className="truncate">{me.business?.name || "Mahar Mini POS"}</span>
                  <PaidBadge plan={me.plan} />
                </p>
                <p className="flex items-center gap-1 truncate text-xs leading-tight text-gray-500 dark:text-zinc-400">
                  <span className="truncate">@{me.user.username}</span>
                  <PaidBadge plan={me.plan} iconOnly />
                </p>
              </div>
            </div>
            <dl className="divide-y divide-gray-100 border-t border-gray-100 text-[13px] dark:divide-night-750 dark:border-night-750">
              {([
                ["Name", me.user.name],
                ["Username", me.user.username],
                ["Role", me.user.roleName],
                ["Business category", BUSINESS_CATEGORY_LABELS[me.modules.category as BusinessCategory] ?? me.modules.category],
                ["Phone", me.business?.phone],
                ["Address", me.business?.address],
                ["City", me.business?.city],
                ["Branches", me.branches.map((branch) => branch.name).join(", ")],
                ["Currency", me.business?.currency],
                ["Plan", me.plan ? (me.plan.plan === "PRO" ? `${me.plan.tier === "FULL" ? "Fully Access" : "Basic Plan"} · ${me.plan.daysLeft} day${me.plan.daysLeft === 1 ? "" : "s"} left` : "Free") : null],
              ] as [string, string | null | undefined][]).filter(([label, value]) => value && !(label === "Username" && sameIdentity(me.user.name, me.user.username))).map(([label, value]) => (
                <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2 py-2">
                  <dt className="text-gray-500 dark:text-zinc-400">{label}</dt>
                  <dd className="min-w-0 break-words font-medium text-gray-900 dark:text-zinc-100">{value}</dd>
                </div>
              ))}
            </dl>
            {!deviceShop && hasPerm("settings.manage") && (
              <Link
                href="/settings#shop"
                onClick={() => setProfileOpen(false)}
                className="mt-3 flex h-9 items-center justify-center rounded-lg bg-brand-600 px-3 text-sm font-medium text-white hover:bg-brand-700"
              >
                Settings
              </Link>
            )}
          </Modal>
        </div>
      </ToastProvider>
    </AuthCtx.Provider>
  );
}
