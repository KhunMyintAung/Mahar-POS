"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { ChevronRight, FileSpreadsheet, LayoutList, LocateFixed, MapPin, Printer, ShieldCheck, Sparkles, Store, TriangleAlert, UserCircle } from "lucide-react";
import { Button, Card, CardTitle, Input, Spinner, Switch, cn, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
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
const McpTokensCard = dynamic(() => import("@/components/McpTokensCard").then((m) => m.McpTokensCard));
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
  // The Pro upgrade card shows only when the shop arrives from the upgrade link/banner (?upgrade=1),
  // not on every visit to Settings.
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The open tab lives in the URL hash, so a reload or a shared link lands on the same one.
  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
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
  const tabs = [
    { key: "shop", label: "Shop", icon: Store },
    ...(hasPrinting ? [{ key: "printing", label: "Printing", icon: Printer }] : []),
    // Google Sheet backup needs the server: not for a shop kept on this device only.
    ...(featureEnabled("reports") && !deviceShop ? [{ key: "sheets", label: "Google Sheet", icon: FileSpreadsheet }] : []),
    { key: "menu", label: "Menu", icon: LayoutList },
    { key: "account", label: "Account", icon: UserCircle },
  ] as const;
  const current = tabs.some((t) => t.key === tab) ? tab : "shop";

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader title={<>Settings</>} />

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
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-brand-800 dark:text-brand-300">
            <Sparkles size={16} className="shrink-0" />Mahar POS Pro
          </span>
          <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs tabular-nums text-brand-700 dark:text-brand-300">
            {me.plan.plan === "PRO"
              ? `Pro · ${me.plan.daysLeft} day${me.plan.daysLeft === 1 ? "" : "s"} left`
              : "Free — upgrade"}
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showUpgrade && <ProUpgradeCard />}
      <Card>
        <CardTitle icon={Store} title="Business profile" className="mb-3" />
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
                className="h-40 w-full rounded-lg border-0 sm:h-48"
                loading="lazy"
                src={`https://www.openstreetmap.org/export/embed.html?bbox=${biz.longitude - 0.004},${biz.latitude - 0.003},${biz.longitude + 0.004},${biz.latitude + 0.003}&layer=mapnik&marker=${biz.latitude},${biz.longitude}`}
              />
            )}
            <p className="text-xs text-gray-500 dark:text-zinc-400">{phoneShop ? "Press the button while you are at the shop. The repair QR page's location button opens this spot." : "Press the button while you are at the shop. This is the spot shown for the shop."}</p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input label="Website" value={biz.website} placeholder="maharpos.shop" onChange={(e) => setBiz({ ...biz, website: e.target.value })} />
            <Input label="Website button text" value={biz.websiteLabel} placeholder="Online Shop" onChange={(e) => setBiz({ ...biz, websiteLabel: e.target.value })} />
          </div>
          <p className="-mt-1 text-xs text-gray-500 dark:text-zinc-400">
            {phoneShop
              ? "The website button on the repair QR page shows this text, for example Game Shop or Visit Our Website."
              : "Shown where the shop links to its website, for example Visit our shop."}
          </p>
          <p className="text-xs text-gray-500 dark:text-zinc-400">{`Time zone: ${data.business.timezone}`}</p>
          <Button disabled={busy} onClick={() => save(() => api("/api/v1/settings", { method: "PATCH", body: biz }))}>Save profile</Button>
        </div>
      </Card>

      <CurrencyCard onSaved={() => { refreshAuth(); }} />

      {featureEnabled("pos") && <TaxSettingsCard />}

      <BusinessLogoCard initial={data.business.logoUrl ?? null} onSaved={() => { refreshAuth(); }} />

      <BranchesCard usersOn={featureEnabled("users")} onShowUsers={showUsers} />

      {/* How the shop gets repair parts: decides where their cost counts in Reports. */}
      {featureEnabled("repair") && <RepairFlowCard />}
      </>}

      {current === "printing" && <>
      <PrinterPaperCard />

      {/* Any shop, including a mini mart. A phone uses it; a computer still prints as before. */}
      <ThirdPartyPrintCard />

      {featureEnabled("repair") && <RepairPrintCard />}
      {featureEnabled("repair") && <RepairVoucherSettingsCard />}

      {/* Phone warranties (new and second-hand); a mini mart sells none. */}
      {featureEnabled("pos") && phoneShop && <WarrantySettingsCard />}
      </>}

      {current === "sheets" && <GsheetSyncCard />}

      {current === "menu" && <>
      <Card>
        <CardTitle icon={LayoutList} title="Sidebar functions" />
        {FEATURE_GROUPS.map((group) => (
          <div key={group} className="mt-3">
            <h4 className="mb-2 text-xs font-semibold uppercase text-gray-500 dark:text-zinc-400">{group}</h4>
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
      {phoneShop && !deviceShop && me?.user.roleName === "Owner" && <PawnSettingsCard />}
      {phoneShop && !deviceShop && featureEnabled("repair") &&
        hasPerm("settings.manage") && <PartnerShopSettingsCard />}
      </>}

      {current === "account" && <>
      {/* Online only / Sync later / Offline for this device's till; a shop kept on this device
          only has no server to reach. */}
      {deviceShop ? <DeviceShopCard /> : featureEnabled("pos") && <NetModeCard />}
      {/* System pop-ups come from the server: not for a shop kept on this device only. */}
      {!deviceShop && <PushNotifyCard />}
      {!deviceShop && me?.user.roleName === "Owner" && <DeviceShopAllowCard />}
      {/* MCP tokens reach the server, so not for a shop kept on this device only. */}
      {!deviceShop && hasPerm("settings.manage") && <McpTokensCard />}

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
          <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300">
            Erases this business and everything in it — wallets and their history, credits,
            sales, purchases, stock, records, users and audit logs. It happens immediately
            and cannot be undone, and there is no copy afterwards.
          </p>
          <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300">
            {`Type ${data.business.name} to confirm.`}
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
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
