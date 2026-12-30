"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { Bot, ChevronRight, LayoutList, LocateFixed, MapPin, MessageCircle, Plug, Search, ShieldCheck, ShoppingCart, Sparkles, Store, TriangleAlert, UserCircle, Wrench } from "lucide-react";
import { Button, Card, CardTitle, DetailsToggle, Input, Spinner, Switch, cn, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import { PaidBadge } from "@/components/PaidBadge";
import { RepairFlowCard } from "@/components/RepairFlowCard";
import { CurrencyCard } from "@/components/CurrencyCard";
import { TaxSettingsCard } from "@/components/TaxSettingsCard";
import { BusinessLogoCard } from "@/components/BusinessLogoCard";
import { BranchesCard } from "@/components/BranchesCard";
import { isDeviceShop } from "@/lib/device";
import {
  defaultFeaturesForMode,
  FEATURE_DEFINITIONS,
  FEATURE_GROUPS,
  moduleSettingFromFeatures,
  parseModuleAccess,
  type FeatureVisibility,
} from "@/lib/modules";
import { PageHeader } from "@/components/PageHeader";
import dynamic from "next/dynamic";

// Cards on the Printing / Google Sheet / Menu / Account tabs, and the Pro
// upgrade card behind ?upgrade=1, load when their tab opens rather than in
// the Settings first bundle. The Shop tab cards stay static.
const RepairVoucherSettingsCard = dynamic(() => import("@/components/RepairVoucherSettingsCard").then((m) => m.RepairVoucherSettingsCard));
const RepairPrintCard = dynamic(() => import("@/components/RepairPrintCard").then((m) => m.RepairPrintCard));
const WarrantySettingsCard = dynamic(() => import("@/components/WarrantySettingsCard").then((m) => m.WarrantySettingsCard));
const PrinterPaperCard = dynamic(() => import("@/components/PrinterPaperCard").then((m) => m.PrinterPaperCard));
const ThirdPartyPrintCard = dynamic(() => import("@/components/ThirdPartyPrintCard").then((m) => m.ThirdPartyPrintCard));
const GsheetSyncCard = dynamic(() => import("@/components/GsheetSyncCard").then((m) => m.GsheetSyncCard));
const DeviceShopCard = dynamic(() => import("@/components/DeviceShopCard").then((m) => m.DeviceShopCard));
const DeviceShopAllowCard = dynamic(() => import("@/components/DeviceShopAllowCard").then((m) => m.DeviceShopAllowCard));
const ProUpgradeCard = dynamic(() => import("@/components/ProUpgradeCard").then((m) => m.ProUpgradeCard));
const PawnSettingsCard = dynamic(() => import("@/components/PawnSettingsCard").then((m) => m.PawnSettingsCard));
const PartnerShopSettingsCard = dynamic(() => import("@/components/PartnerShopSettingsCard").then((m) => m.PartnerShopSettingsCard));
const NetModeCard = dynamic(() => import("@/components/NetModeBar").then((m) => m.NetModeCard));
const PushNotifyCard = dynamic(() => import("@/components/NetModeBar").then((m) => m.PushNotifyCard));

interface SettingsData {
  business: { id: string; name: string; logoUrl?: string | null; phone?: string; address?: string; telegram?: string; website?: string; websiteLabel?: string | null; city?: string | null; latitude?: number | null; longitude?: number | null; currency: string; timezone: string };
  settings: Record<string, Record<string, unknown>>;
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [biz, setBiz] = useState({
    name: "", phone: "", address: "", telegram: "", website: "", websiteLabel: "", city: "",
    latitude: null as number | null, longitude: null as number | null,
  });
  const [locating, setLocating] = useState(false);
  const [features, setFeatures] = useState<FeatureVisibility>(
    defaultFeaturesForMode("WALLET_ONLY")
  );
  const [busy, setBusy] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState("shop");
  const [query, setQuery] = useState("");
  // The Pro upgrade card shows only when the shop arrives from the upgrade link/banner (?upgrade=1),
  // not on every visit to Settings.
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The open tab lives in the URL hash, so a reload or a shared link lands on the same one.
  useEffect(() => {
    const alias: Record<string, string> = { printing: "sales", sheets: "connect" };
    const fromHash = alias[window.location.hash.slice(1)] ?? window.location.hash.slice(1);
    if (fromHash) {
      const timer = window.setTimeout(() => setTab(fromHash), 0);
      return () => window.clearTimeout(timer);
    }
  }, []);
  function selectTab(key: string) {
    setTab(key);
    window.history.replaceState(null, "", `#${key}`);
  }
  const { push } = useToast();
  const { refreshAuth, me, featureEnabled, phoneShop, hasPerm } = useAuth();

  async function deleteBusiness() {
    setDeleting(true);
    try {
      await api("/api/v1/account/delete", { method: "POST", body: { confirmName: deleteConfirm.trim() } });
      // The account no longer exists, so there is nothing to return to — leave the app
      // entirely rather than routing to a page that would fail to load.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load: the account is gone
      window.location.href = "/login";
    } catch (e) {
      push(e instanceof Error ? e.message : "Delete failed", "error");
      setDeleting(false);
    }
  }

  const load = useCallback(() => {
    api<SettingsData>("/api/v1/settings").then((d) => {
      if (!d?.business) {
        setLoadError("Could not load settings");
        return;
      }
      setData(d);
      setLoadError(null);
      setBiz({
        name: d.business.name ?? "", phone: d.business.phone ?? "", address: d.business.address ?? "",
        telegram: d.business.telegram ?? "", website: d.business.website ?? "",
        websiteLabel: d.business.websiteLabel ?? "", city: d.business.city ?? "",
        latitude: d.business.latitude ?? null, longitude: d.business.longitude ?? null,
      });
      setFeatures(parseModuleAccess(d.settings?.modules ?? { miniMartEnabled: true }).features);
    }).catch((e) => {
      const message = e instanceof Error ? e.message : "Could not load settings";
      setLoadError(message);
      push(message, "error");
    });
  }, [push]);
  useEffect(load, [load]);

  // The upgrade banner links here with ?upgrade=1; show the Pro card and bring it into view.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("upgrade") !== "1") return;
    const reveal = setTimeout(() => { setShowUpgrade(true); setTab("shop"); }, 0);
    const t = setTimeout(() => document.getElementById("upgrade")?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
    return () => { clearTimeout(reveal); clearTimeout(t); };
  }, []);

  /** Pins the shop where this device is now and fills in the city (and the address, when it
   *  is still empty) from the map. */
  function locateShop() {
    if (!navigator.geolocation) { push("This browser cannot share its location", "error"); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const latitude = Math.round(pos.coords.latitude * 1e6) / 1e6;
      const longitude = Math.round(pos.coords.longitude * 1e6) / 1e6;
      try {
        const place = await api<{ city: string; address: string }>(`/api/v1/settings/geocode?lat=${latitude}&lng=${longitude}`);
        setBiz((b) => ({ ...b, latitude, longitude, city: place.city || b.city, address: b.address || place.address }));
        push(place.city ? `Location found: ${place.city}` : "Location found");
      } catch {
        setBiz((b) => ({ ...b, latitude, longitude }));
        push("Location found");
      } finally {
        setLocating(false);
      }
    }, (err) => {
      setLocating(false);
      push(err.code === err.PERMISSION_DENIED ? "Location permission was blocked. Allow it in the browser and try again." : "Could not get the location", "error");
    }, { enableHighAccuracy: true, timeout: 15000 });
  }

  async function save(fn: () => Promise<unknown>, saved = "Settings saved") {
    setBusy(true);
    try {
      await fn();
      push(saved);
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  /** Switches the Users & Roles menu on and opens it. */
  async function showUsers() {
    const next = { ...features, users: true };
    try {
      await api("/api/v1/settings", { method: "PUT", body: { key: "modules", value: moduleSettingFromFeatures(next) } });
      setFeatures(next);
      await refreshAuth();
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load rebuilds the menus for the new modules
      window.location.href = "/users";
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    }
  }

  if (!data) {
    if (loadError) {
      return (
        <div className="mx-auto max-w-3xl space-y-3">
          <PageHeader title={<>Settings</>} />
          <Card>
            <p className="text-sm text-red-700 dark:text-red-400">{loadError}</p>
            <Button className="mt-3" onClick={() => { setLoadError(null); load(); }}>Try again</Button>
          </Card>
        </div>
      );
    }
    return <Spinner />;
  }

  // One section at a time instead of one long page. Printing appears only for shops that
  // print vouchers or warranty cards.
  const hasPrinting = featureEnabled("pos") || featureEnabled("repair");
  const deviceShop = isDeviceShop();
  const hasServices = featureEnabled("repair") || (phoneShop && !deviceShop);
  // Grouped by topic so related cards sit together: shop facts, selling,
  // services (repair/pawn/partner), the sidebar menu, outside connections
  // (Sheet/Telegram/MCP), then the account itself. Old hashes (#printing,
  // #sheets) are aliased above so saved links still land in the right group.
  const tabs = [
    { key: "shop", label: "Shop details", icon: Store },
    ...(hasPrinting ? [{ key: "sales", label: "Sales & printing", icon: ShoppingCart }] : []),
    ...(hasServices ? [{ key: "services", label: "Services", icon: Wrench }] : []),
    { key: "menu", label: "Menu", icon: LayoutList },
    ...(!deviceShop ? [{ key: "connect", label: "Connections", icon: Plug }] : []),
    { key: "account", label: "Account", icon: UserCircle },
  ] as const;
  const current = tabs.some((t) => t.key === tab) ? tab : "shop";
  // Search jumps to the group holding a card, instead of hunting through tabs.
  const searchIndex: { label: string; keywords: string; tab: string; href?: string }[] = [
    { label: "Business profile", keywords: "name phone address city location website logo branch", tab: "shop" },
    { label: "Currency", keywords: "money kyat mmk exchange", tab: "sales" },
    { label: "Tax", keywords: "vat percent", tab: "sales" },
    { label: "Printing", keywords: "printer paper receipt voucher warranty slip", tab: "sales" },
    { label: "Repair, pawn & partner shops", keywords: "repair flow pawn partner interest", tab: "services" },
    { label: "Sidebar functions", keywords: "menu modules show hide", tab: "menu" },
    { label: "Google Sheet", keywords: "sheet backup sync export", tab: "connect" },
    { label: "Telegram", keywords: "bot message report", tab: "connect", href: "/telegram" },
    { label: "MCP Server", keywords: "mcp ai token claude chatgpt cursor bot api", tab: "connect", href: "/mcp" },
    { label: "Notifications & offline", keywords: "push notify offline sync net mode", tab: "connect" },
    { label: "Privacy and account", keywords: "privacy delete account device backup", tab: "account" },
  ].filter((entry) => tabs.some((t) => t.key === entry.tab));
  const q = query.trim().toLowerCase();
  const searchHits = q ? searchIndex.filter((e) => `${e.label} ${e.keywords}`.toLowerCase().includes(q)) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader title={<>Settings</>} />

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search settings"
          aria-label="Search settings"
          className="h-9 w-full rounded-xl border border-gray-200 bg-white pl-8 pr-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 dark:border-night-700 dark:bg-night-850 dark:text-zinc-100"
        />
        {q && (
          <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg dark:border-night-700 dark:bg-night-850">
            {searchHits.length === 0
              ? <p className="px-3 py-2 text-sm text-gray-500 dark:text-zinc-400">No setting found</p>
              : searchHits.map((hit) => (
                <button
                  key={hit.label}
                  type="button"
                  className="flex min-h-9 w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-gray-50 dark:hover:bg-night-800"
                  onClick={() => { setQuery(""); if (hit.href) window.location.href = hit.href; else selectTab(hit.tab); }}
                >
                  <span className="font-medium">{hit.label}</span>
                  <span className="shrink-0 text-xs text-gray-500 dark:text-zinc-400">{tabs.find((t) => t.key === hit.tab)?.label}</span>
                </button>
              ))}
          </div>
        )}
      </div>

      <div className="flex gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1 dark:bg-night-800" role="tablist" aria-label="Settings">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => selectTab(t.key)}
            className={cn(
              "flex min-h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition sm:min-w-0 sm:flex-1 sm:px-3 sm:text-sm",
              current === t.key ? "bg-white text-brand-700 shadow dark:bg-night-700 dark:text-brand-300" : "text-gray-600 hover:text-gray-900 dark:hover:text-zinc-100 dark:text-zinc-300"
            )}
          >
            <t.icon size={16} />{t.label}
          </button>
        ))}
      </div>

      {current === "shop" && <>
      {/* A quiet, always-there way in to the Pro screen: the big card stays hidden until this
          (or the upgrade banner) opens it, but the plan and days left are always visible. */}
      {!showUpgrade && me?.plan && (
        <button
          type="button"
          onClick={() => { setShowUpgrade(true); setTimeout(() => document.getElementById("upgrade")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }}
          className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50/60 px-3 py-2 text-left transition hover:bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10 dark:hover:bg-brand-500/15"
        >
          <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-brand-800 dark:text-brand-300">
            <Sparkles size={16} className="shrink-0" />
            <span className="truncate whitespace-nowrap">Mahar POS</span>
            <PaidBadge plan={me.plan} />
            {me.plan.plan !== "PRO" && <span className="shrink-0 whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600 dark:bg-night-800 dark:text-zinc-300">Free</span>}
          </span>
          <span className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs tabular-nums text-brand-700 dark:text-brand-300">
            {me.plan.plan === "PRO"
              ? `${me.plan.daysLeft} day${me.plan.daysLeft === 1 ? "" : "s"} left`
              : "Upgrade"}
            <ChevronRight size={16} className="shrink-0" />
          </span>
        </button>
      )}
      {showUpgrade && <ProUpgradeCard />}
      <Card>
        <CardTitle icon={Store} title="Business profile" className="mb-2"><PaidBadge plan={me?.plan} /></CardTitle>
        <div className="space-y-2.5">
          <Input label="Business name" value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} />
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input label="Phone" value={biz.phone} onChange={(e) => setBiz({ ...biz, phone: e.target.value })} />
            <Input label="Telegram" value={biz.telegram} onChange={(e) => setBiz({ ...biz, telegram: e.target.value })} />
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Input label="Address" value={biz.address} onChange={(e) => setBiz({ ...biz, address: e.target.value })} />
            </div>
            <Input label="City" value={biz.city} onChange={(e) => setBiz({ ...biz, city: e.target.value })} />
          </div>

          <div className="space-y-2 rounded-lg border border-gray-200 p-2.5 dark:border-night-750">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin size={16} className="shrink-0 text-gray-400" />
                <div>
                  <div className="text-sm font-medium">Shop location</div>
                  <div className="truncate text-xs tabular-nums text-gray-500 dark:text-zinc-400">
                    {biz.latitude != null && biz.longitude != null ? `${biz.latitude}, ${biz.longitude}` : "Not pinned yet"}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {biz.latitude != null && (
                  <Button size="sm" variant="ghost" onClick={() => setBiz({ ...biz, latitude: null, longitude: null })}>Remove</Button>
                )}
                <Button size="sm" variant="secondary" disabled={locating} onClick={locateShop}>
                  <LocateFixed size={14} className="mr-1 inline" />{locating ? "Finding…" : "Use my current location"}
                </Button>
              </div>
            </div>
            {biz.latitude != null && biz.longitude != null && (
              <iframe
                title="Shop location"
                className="h-36 w-full rounded-lg border-0 sm:h-44"
                loading="lazy"
                src={`https://www.openstreetmap.org/export/embed.html?bbox=${biz.longitude - 0.004},${biz.latitude - 0.003},${biz.longitude + 0.004},${biz.latitude + 0.003}&layer=mapnik&marker=${biz.latitude},${biz.longitude}`}
              />
            )}
            <DetailsToggle>
              <p>{phoneShop ? "Press the button while you are at the shop. The repair QR page's location button opens this spot." : "Press the button while you are at the shop. This is the spot shown for the shop."}</p>
            </DetailsToggle>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input label="Website" value={biz.website} placeholder="maharpos.shop" onChange={(e) => setBiz({ ...biz, website: e.target.value })} />
            <Input label="Website button text" value={biz.websiteLabel} placeholder="Online Shop" onChange={(e) => setBiz({ ...biz, websiteLabel: e.target.value })} />
          </div>
          <DetailsToggle className="-mt-1">
            <p>
              {phoneShop
                ? "The website button on the repair QR page shows this text, for example Game Shop or Visit Our Website."
                : "Shown where the shop links to its website, for example Visit our shop."}
            </p>
          </DetailsToggle>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-gray-500 dark:text-zinc-400">{`Time zone: ${data.business.timezone}`}</p>
            <Button disabled={busy} onClick={() => save(async () => {
              await api("/api/v1/settings", { method: "PATCH", body: biz });
              // Slips read the shop name, phone and address from the signed-in
              // profile, so refresh it or a just-saved address stays off the
              // slip (and the test print) until the page is reloaded.
              await refreshAuth();
            })}>Save profile</Button>
          </div>
        </div>
      </Card>

      <BusinessLogoCard initial={data.business.logoUrl ?? null} onSaved={() => { refreshAuth(); }} />

      <BranchesCard usersOn={featureEnabled("users")} onShowUsers={showUsers} />
      </>}

      {current === "sales" && <>
      <CurrencyCard onSaved={() => { refreshAuth(); }} />

      {featureEnabled("pos") && <TaxSettingsCard />}

      <PrinterPaperCard />

      {/* Any shop, including a mini mart. A phone uses it; a computer still prints as before. */}
      <ThirdPartyPrintCard />

      {featureEnabled("repair") && <RepairPrintCard />}
      {featureEnabled("repair") && <RepairVoucherSettingsCard />}

      {/* Phone warranties (new and second-hand); a mini mart sells none. */}
      {featureEnabled("pos") && phoneShop && <WarrantySettingsCard />}
      </>}

      {current === "services" && <>
      {/* How the shop gets repair parts: decides where their cost counts in Reports. */}
      {featureEnabled("repair") && <RepairFlowCard />}
      {phoneShop && !deviceShop && me?.user.roleName === "Owner" && <PawnSettingsCard />}
      {phoneShop && !deviceShop && featureEnabled("repair") &&
        hasPerm("settings.manage") && <PartnerShopSettingsCard />}
      </>}

      {current === "connect" && <>
      {featureEnabled("reports") && <GsheetSyncCard />}
      <Card>
        <CardTitle icon={Plug} title="Connections" />
        <div className="mt-2 divide-y divide-gray-100 dark:divide-night-750">
          <Link href="/telegram" className="flex min-h-11 items-center gap-2.5 py-1.5 text-sm font-medium hover:text-brand-700 dark:hover:text-brand-300">
            <MessageCircle size={17} className="shrink-0 text-brand-600 dark:text-brand-400" />
            <span className="min-w-0 flex-1">Telegram</span>
            <ChevronRight size={16} className="shrink-0 text-gray-400" />
          </Link>
          {hasPerm("settings.manage") && (
            <Link href="/mcp" className="flex min-h-11 items-center gap-2.5 py-1.5 text-sm font-medium hover:text-brand-700 dark:hover:text-brand-300">
              <Bot size={17} className="shrink-0 text-brand-600 dark:text-brand-400" />
              <span className="min-w-0 flex-1">MCP Server</span>
              <ChevronRight size={16} className="shrink-0 text-gray-400" />
            </Link>
          )}
        </div>
      </Card>
      {featureEnabled("pos") && <NetModeCard />}
      <PushNotifyCard />
      </>}

      {current === "menu" && <>
      <Card>
        <CardTitle icon={LayoutList} title="Sidebar functions" />
        {FEATURE_GROUPS.map((group) => (
          <div key={group} className="mt-2.5">
            <h4 className="mb-1.5 text-xs font-semibold uppercase text-gray-500 dark:text-zinc-400">{group}</h4>
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-night-750 dark:border-night-750">
              {FEATURE_DEFINITIONS
                .filter((item) => item.group === group)
                .map((item) => (
                <div key={item.key} className="flex min-h-11 items-center justify-between gap-3 px-3 py-1.5">
                  <span className="min-w-0 text-sm font-medium leading-snug text-gray-700 dark:text-zinc-200">{item.label}</span>
                  <Switch
                    on={features[item.key]}
                    label={item.label}
                    onChange={(on) => setFeatures((current) => ({ ...current, [item.key]: on }))}
                  />
                </div>
                ))}
            </div>
          </div>
        ))}
        <Button
          className="mt-3"
          disabled={busy}
          onClick={() => save(async () => {
            await api("/api/v1/settings", { method: "PUT", body: { key: "modules", value: moduleSettingFromFeatures(features) } });
            await refreshAuth();
          }, "Module setting saved")}
        >
          Save sidebar functions
        </Button>
      </Card>
      </>}

      {current === "account" && <>
      {/* Online only / Sync later / Offline for this device's till; a shop kept on this device
          only has no server to reach. */}
      {deviceShop && <DeviceShopCard />}
      {!deviceShop && me?.user.roleName === "Owner" && <DeviceShopAllowCard />}

      {!deviceShop && <Card>
        <CardTitle icon={ShieldCheck} title="Privacy and account" />
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
          <Link className="inline-flex min-h-9 items-center rounded-lg px-1 font-medium text-brand-600 hover:bg-brand-50 hover:text-brand-700 dark:text-brand-300 dark:hover:bg-brand-500/10" href="/privacy">Privacy policy</Link>
          <Link className="inline-flex min-h-9 items-center rounded-lg px-1 font-medium text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-500/10" href="/account-deletion">Request account deletion</Link>
        </div>
      </Card>}

      {me?.user.roleName === "Owner" && !deviceShop && (
        <Card className="border-red-300 dark:border-red-500/30">
          <CardTitle icon={TriangleAlert} tone="red" title="Delete this business" />
          <p className="mt-1.5 text-[13px] leading-snug text-gray-600 dark:text-zinc-300">
            Erases this business and everything in it — wallets and their history, credits,
            sales, purchases, stock, records, users and audit logs. It happens immediately
            and cannot be undone, and there is no copy afterwards.
          </p>
          <p className="mt-1.5 text-[13px] leading-snug text-gray-600 dark:text-zinc-300">
            {`Type ${data.business.name} to confirm.`}
          </p>
          <div className="mt-2.5 flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-52">
              <Input
                label="Business name"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder="Type the business name"
              />
            </div>
            <Button
              variant="danger"
              disabled={deleting || deleteConfirm.trim().toLowerCase() !== data.business.name.trim().toLowerCase()}
              onClick={deleteBusiness}
            >
              {deleting ? "Deleting…" : "Delete permanently"}
            </Button>
          </div>
        </Card>
      )}
      </>}
    </div>
  );
}
