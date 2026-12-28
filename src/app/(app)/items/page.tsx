"use client";

import { shopZone } from "@/lib/dates";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { correctProductName } from "@/lib/autoCorrect";
import { ChevronDown, Plus } from "lucide-react";
import { ActionsMenu } from "@/components/ActionsMenu";
import { api } from "@/lib/client";
import { getNetMode, isNetworkError } from "@/lib/netMode";
import { fmtMoney } from "@/lib/format";
import { Button, Card, Input, Select, Modal, Spinner, Table, Empty, cn, useToast } from "@/components/ui";
import { PHONE_CONDITIONS, isCoverCategory, isMarginPriced, isPhoneCategory, isSecondHandPhone, isStickerCategory } from "@/lib/itemCategoryPresets";
import { CATEGORY_SEP } from "@/lib/productCsv";
import { Paginated } from "@/components/Pager";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { BarcodeInput } from "@/components/BarcodeScanner";
import { ProductImport } from "@/components/ProductImport";
import { CategoryManager, type MetaCategory, type MetaUnit } from "@/components/CategoryManager";
import { repriced, validRule, type RepriceDirection, type RepriceMode, type RepriceRule } from "@/lib/reprice";
import { PageHeader } from "@/components/PageHeader";
import { groupByModel, priceSpan, variantLabel, variantName } from "@/lib/variants";
import { LABEL_SIZES, itemLabelsHtml, itemMatchesQuery, labelCalibration, labelCopies, labelSizeOf, parseBarcodeList, parseTagList, stickerCode, stickerName, stickerRows } from "@/lib/itemMaster";
import { loadLabelCalibration, printStickers, saveLabelCalibration } from "@/lib/printLabels";
import { StockAdjustModal, StockMovements, type StockLevel } from "@/components/StockTools";
import { StockTransfers } from "@/components/StockTransfers";
import { StockCounts } from "@/components/StockCounts";
import { ImeiListModal, ImeiMatches } from "@/components/ImeiTools";
import { EXPIRY_WARN_DAYS, daysLeft } from "@/lib/expiry";
import { useRefreshOnReturn } from "@/lib/useRefreshOnReturn";

interface Item {
  id: string; name: string; sku: string; barcode?: string; active: boolean;
  costPrice: string; sellingPrice: string; minStock: number; trackSerial?: boolean;
  latestPurchasePrice?: string | null;
  /** False: unlimited quantity, no stock is counted. */
  trackStock?: boolean;
  categoryId?: string | null; unitId?: string | null;
  category?: { name: string; parentName?: string | null }; unit?: { name: string };
  stockLevels: { branchId: string; quantity: number }[];
  /** Variants: the model this item belongs to, and what sets it apart. */
  model?: string | null; variant?: string | null;
  /** A cover/case accessory: the phone it fits. */
  fitsModel?: string | null;
  /** Short name printed on the barcode sticker. */
  labelName?: string | null;
  /** Phones this one part fits. */
  compatibleModels?: string[];
  /** Barcodes besides the main one; each sells this same item. */
  extraBarcodes?: string[];
  /** In-stock phone units: one label per IMEI. */
  imeis?: string[];
  /** Best before (a mini mart's food, drinks, medicine), as an ISO date. */
  expiresAt?: string | null;
  /** A second-hand phone: its condition and battery health (%). */
  condition?: string | null; batteryHealth?: number | null;
}
/** "Good · Battery 87%" for a second-hand phone; empty when neither is set. */
const conditionText = (it: { condition?: string | null; batteryHealth?: number | null }) =>
  [it.condition, it.batteryHealth != null ? `Battery ${it.batteryHealth}%` : ""].filter(Boolean).join(" · ");

const money = (v: string | number) => Number(String(v).replace(/,/g, "")) || 0;
/** Profit as a percent of the selling price (what is left after cost), for the pricing helper. */
const marginPctOf = (cost: string | number, selling: string | number) => {
  const s = money(selling), c = money(cost);
  return s > 0 ? String(Math.round(((s - c) / s) * 100)) : "";
};
/** The cost that leaves `pct`% profit on `selling`. */
const costForMargin = (selling: string | number, pct: string | number) => {
  const s = money(selling), p = Number(pct) || 0;
  return s > 0 ? String(Math.round(s * (1 - p / 100))) : "";
};
/** A soft tint for a stock count, so empty, running-low and healthy stock read at a glance:
 *  none left is red, at or under the minimum (or 2 when none is set) is amber, a few is
 *  plain, and plenty is green. */
function qtyTone(qty: number, minStock: number) {
  const low = Math.max(minStock, 2);
  if (qty <= 0) return "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300";
  if (qty <= low) return "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300";
  if (qty < low * 3) return "bg-gray-100 text-gray-700 dark:bg-night-800 dark:text-zinc-200";
  return "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300";
}
const QtyPill = ({ qty, minStock }: { qty: number; minStock: number }) => (
  <span className={cn("inline-block min-w-8 whitespace-nowrap rounded-md px-1.5 py-0.5 text-center tabular-nums leading-snug", qtyTone(qty, minStock))}>{qty}</span>
);

/** The form's number boxes hold what was typed. A zero shows as an empty box with a grey 0, so
 *  there is nothing to delete before typing; an empty box is saved as 0. */
const moneyBox = (minor: string) => (BigInt(minor) === 0n ? "" : (Number(BigInt(minor)) / 100).toString());
const minStockBox = (n: number) => (n === 0 ? "" : String(n));
const minStockValue = (box: string) => Math.max(0, parseInt(box) || 0);

const UnlimitedPill = () => (
  <span className="inline-block whitespace-nowrap rounded-md bg-brand-50 px-1.5 py-0.5 text-center text-xs leading-snug text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">Unlimited</span>
);

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: shopZone() }).format(new Date());
/** Expired (red) or within a month of it (amber); nothing while there is time. */
const ExpiryPill = ({ expiresAt }: { expiresAt: string }) => {
  const days = daysLeft(expiresAt, today());
  if (days > EXPIRY_WARN_DAYS) return null;
  return (
    <span className={cn("shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold leading-snug tabular-nums", days < 0 ? "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300" : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300")}>
      {days < 0 ? "Expired" : days === 0 ? "Expires today" : `${days}d left`}
    </span>
  );
};

interface Meta { categories: MetaCategory[]; units: MetaUnit[] }

export default function ItemsPage() {
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [meta, setMeta] = useState<Meta>({ categories: [], units: [] });
  /** Adding a category from the item form: a main one, or a sub-category under the main picked. */
  const [newCat, setNewCat] = useState<{ parentId: string | null; name: string } | null>(null);
  /** The third category level stays hidden behind a small + (rarely needed, and a second
   *  "Sub-category" box confuses people). Holds the sub-category id it was opened for. */
  const [thirdOpenFor, setThirdOpenFor] = useState<string | null>(null);
  /** Sticker name / compatible models / extra barcodes: rarely touched, so they stay
   *  behind one toggle. null = not touched yet (open only when a value exists). */
  const [stickerOpen, setStickerOpen] = useState<boolean | null>(null);
  const [addingCat, setAddingCat] = useState(false);
  const [q, setQ] = useState("");
  const [showNew, setShowNew] = useNewModal();
  const [editItem, setEditItem] = useState<Item | null>(null);
  const [showMeta, setShowMeta] = useState(false);
  const [showImport, setShowImport] = useState(false);
  /** Stickers for one item, or for every item in the category on screen. */
  const [labelJob, setLabelJob] = useState<null | { mode: "item" | "category"; itemId?: string }>(null);
  const [labelSizeId, setLabelSizeId] = useState<string>(() =>
    labelSizeOf(typeof window === "undefined" ? null : window.localStorage.getItem("mahar-label-size")).id);
  const [labelQty, setLabelQty] = useState("1");
  /** Label roll calibration on this device: liner gap and vertical offset, mm. */
  const [labelGap, setLabelGap] = useState(() => String(loadLabelCalibration().gapMm));
  const [labelOffset, setLabelOffset] = useState(() => String(loadLabelCalibration().offsetMm));
  const calibration = labelCalibration({ gapMm: labelGap, offsetMm: labelOffset });
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState("ALL");
  /** The item whose full name and details are open under its row (names stay one line). */
  const [detailId, setDetailId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<"reprice" | "delete" | null>(null);
  const [rule, setRule] = useState<{ mode: RepriceMode; value: string; direction: RepriceDirection; roundTo: string }>(
    { mode: "percent", value: "", direction: "down", roundTo: "100" }
  );
  const { push } = useToast();
  const { hasPerm, featureEnabled, branches, defaultBranchId, phoneShop, me } = useAuth();
  const currency = useCurrency();
  /** A mini mart's shelves are groceries. Phone fields stay off that form. */
  const miniMart = me?.modules.category === "MINI_MART";

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function runBulk() {
    if (!bulk) return;
    setBusy(true);
    try {
      const ids = [...selected];
      if (bulk === "delete") {
        const r = await api<{ deleted: number }>("/api/v1/items/bulk", { method: "POST", body: { action: "delete", ids } });
        push(`${r.deleted} item(s) deleted`);
      } else {
        const r = await api<{ updated: number }>("/api/v1/items/bulk", {
          method: "POST",
          body: { action: "reprice", ids, rule: parsedRule },
        });
        push(`${r.updated} price(s) changed`);
      }
      setBulk(null);
      setSelected(new Set());
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const parsedRule: RepriceRule = {
    mode: rule.mode,
    value: Number(rule.value),
    direction: rule.direction,
    roundTo: Number(rule.roundTo) || 0,
  };
  const ruleProblem = rule.value.trim() === "" ? "Enter a number" : validRule(parsedRule);

  const empty = { name: "", sku: "", barcode: "", categoryId: "", unitId: "", costPrice: "", sellingPrice: "", minStock: "", trackSerial: false, trackStock: true, openingStock: "", model: "", variant: "", expiresAt: "", condition: "", batteryHealth: "", fitsModel: "", profitPct: "", labelName: "", compatibleModels: "", extraBarcodes: "" };
  // The item a new variant is copied from, so it can be put under the same model too.
  const [variantOf, setVariantOf] = useState<Item | null>(null);
  // Models whose variants are shown in the list (closed by default).
  const [openModels, setOpenModels] = useState<Set<string>>(new Set());
  const [form, setForm] = useState(empty);
  // Stock, merged in from the old Stock page: the movements tab, each item's stock levels,
  // a low-stock filter, and the Adjust and IMEI dialogs.
  const [view, setView] = useState<"items" | "movements" | "transfers" | "count">("items");
  const [levels, setLevels] = useState<Map<string, StockLevel>>(new Map());
  const [lowOnly, setLowOnly] = useState(false);
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [adjustFor, setAdjustFor] = useState<StockLevel | null>(null);
  const [imeiFor, setImeiFor] = useState<StockLevel | null>(null);
  const canStock = featureEnabled("stock") && hasPerm("stock.view");
  // The server sends 0 for the cost to a cashier or technician; the page shows "—" instead.
  const showCost = hasPerm("report.view") || hasPerm("item.manage");
  const itemPurchasePrice = (item: Item) => item.latestPurchasePrice ?? item.costPrice;
  const purchasePriceText = (item: Item) => (showCost ? fmtMoney(itemPurchasePrice(item)) : "—");
  // The whole path: "Accessory › Earphone", "Phone › Second › iPhone".
  const catLabel = (id: string | null | undefined, fallback?: string) => {
    const names: string[] = [];
    const seen = new Set<string>();
    let cur = id ? meta.categories.find((x) => x.id === id) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      names.push(cur.name);
      const parentId = cur.parentId;
      cur = parentId ? meta.categories.find((x) => x.id === parentId) : undefined;
    }
    if (!names.length) return fallback;
    return names.reverse().join(CATEGORY_SEP);
  };
  /** Path used to tell a second-hand phone from a new-stock one. Meta when it has loaded;
   *  otherwise the parent and name the item API already sent (Phone › Second › iPhone). */
  const categoryPath = (id: string | null | undefined, item?: { categoryId?: string | null; category?: { name?: string | null; parentName?: string | null } | null } | null) =>
    catLabel(id, item && item.categoryId === id ? [item.category?.parentName, item.category?.name].filter(Boolean).join(CATEGORY_SEP) : undefined) ?? "";

  // Only the newest load may set the list: a slow earlier answer (the first page load,
  // a search) must not overwrite the list a create/adjust just refreshed.
  const loadSeq = useRef(0);
  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    const params = new URLSearchParams({ pageSize: "1000", latestPurchasePrice: "1" });
    if (q) params.set("q", q);
    const original = "/api/v1/items?pageSize=1000";
    const all = `${original}&latestPurchasePrice=1`;
    const url = `/api/v1/items?${params}`;
    api<{ items: Item[] }>(url)
      .catch(async (e) => {
        // No internet: the whole kept list, searched on this device.
        if (getNetMode() === "online" || !isNetworkError(e)) throw e;
        const words = q.trim().toLowerCase();
        const kept = url === all
          ? await api<{ items: Item[] }>(original)
          : await api<{ items: Item[] }>(all).catch((error) => {
            if (!isNetworkError(error)) throw error;
            return api<{ items: Item[] }>(original);
          });
        return { items: kept.items.filter((it) => itemMatchesQuery(words, it)) };
      })
      .then((d) => {
        if (seq !== loadSeq.current) return;
        setItems(d.items);
        // A bulk action only ever touches what is on screen.
        const shown = new Set(d.items.map((it) => it.id));
        setSelected((current) => new Set([...current].filter((id) => shown.has(id))));
      })
      .catch((e) => { if (seq === loadSeq.current) push(e.message, "error"); });
    api<Meta>("/api/v1/item-meta").then((m) => { if (seq === loadSeq.current) setMeta(m); }).catch(() => {});
    if (canStock) api<StockLevel[]>("/api/v1/stock").then((ls) => { if (seq === loadSeq.current) setLevels(new Map(ls.map((l) => [l.itemId, l]))); }).catch(() => {});
  }, [q, push, canStock]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);
  useRefreshOnReturn(load);

  async function save() {
    setBusy(true);
    try {
      const path = categoryPath(form.categoryId, editItem);
      const sticker = !miniMart && isStickerCategory(path);
      // A mini mart does not send the phone fields, so a saved IMEI or model is left as it is.
      const phone = miniMart ? {} : {
        trackSerial: form.trackSerial,
        model: form.model,
        variant: form.model ? form.variant : "",
        condition: form.condition.trim(),
        fitsModel: form.fitsModel.trim(),
        batteryHealth: form.batteryHealth === "" ? null : Math.min(100, Math.max(0, parseInt(form.batteryHealth) || 0)),
      };
      const stickerBody = sticker ? {
        labelName: form.labelName.trim(),
        compatibleModels: parseTagList(form.compatibleModels),
        extraBarcodes: parseBarcodeList(form.extraBarcodes),
      } : {};
      if (editItem) {
        await api(`/api/v1/items/${editItem.id}`, {
          method: "PATCH",
          body: {
            name: form.name, barcode: form.barcode || undefined,
            categoryId: form.categoryId || null, unitId: form.unitId || null,
            costPrice: form.costPrice || "0", sellingPrice: form.sellingPrice || "0", minStock: minStockValue(form.minStock),
            trackStock: form.trackStock,
            expiresAt: form.expiresAt,
            ...phone,
            ...stickerBody,
          },
        });
        push("Item updated");
      } else {
        await api("/api/v1/items", {
          method: "POST",
          body: {
            name: form.name,
            sku: form.sku,
            costPrice: form.costPrice || "0",
            sellingPrice: form.sellingPrice || "0",
            minStock: minStockValue(form.minStock),
            trackStock: form.trackStock,
            openingStock: form.trackStock && !form.trackSerial ? Math.max(0, parseInt(form.openingStock) || 0) : 0,
            expiresAt: form.expiresAt,
            barcode: form.barcode || undefined,
            categoryId: form.categoryId || undefined,
            unitId: form.unitId || undefined,
            ...(miniMart ? {} : {
              trackSerial: form.trackSerial,
              model: form.model || undefined,
              variant: form.model ? form.variant || undefined : undefined,
              condition: form.condition.trim() || undefined,
              fitsModel: form.fitsModel.trim() || undefined,
              batteryHealth: form.batteryHealth === "" ? undefined : Math.min(100, Math.max(0, parseInt(form.batteryHealth) || 0)),
            }),
            ...(sticker ? {
              labelName: form.labelName.trim() || undefined,
              compatibleModels: parseTagList(form.compatibleModels),
              extraBarcodes: parseBarcodeList(form.extraBarcodes),
            } : {}),
          },
        });
        // A variant made from an item that had no model yet: put that item under it too.
        if (variantOf && !variantOf.model && form.model) {
          await api(`/api/v1/items/${variantOf.id}`, { method: "PATCH", body: { model: form.model } });
        }
        push("Item created");
      }
      setShowNew(false); setEditItem(null); setVariantOf(null); setForm(empty); setThirdOpenFor(null); setStickerOpen(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!items) return <Spinner />;

  // Filtered by category the same way as Stock, so a whole shelf — all the glass, all the
  // spare parts — can be picked out and selected at once.
  const NONE = "—";
  const categoryOf = (it: Item) => catLabel(it.categoryId, it.category?.parentName ? `${it.category.parentName}${CATEGORY_SEP}${it.category.name}` : it.category?.name) ?? NONE;
  // The chips show main categories only; a main one picked shows its sub-categories in a
  // second row, and Phone › Second (like New) shows its own in a third.
  const mainOf = (it: Item) => categoryOf(it).split(CATEGORY_SEP)[0];
  const byNone = (a: string, b: string) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b));
  const categories = [...new Set(items.map(mainOf))].sort(byNone);
  const openParts = category === "ALL" ? [] : category.split(CATEGORY_SEP);
  const openMain = openParts[0] ?? null;
  const openMid = openParts.length >= 2 ? openParts.slice(0, 2).join(CATEGORY_SEP) : null;
  const subChips = openMain
    ? [...new Set(items.filter((it) => mainOf(it) === openMain).map((it) => {
        const parts = categoryOf(it).split(CATEGORY_SEP);
        return parts.length >= 2 ? parts.slice(0, 2).join(CATEGORY_SEP) : "";
      }).filter(Boolean))].sort()
    : [];
  const thirdChips = openMid
    ? [...new Set(items.filter((it) => categoryOf(it).startsWith(openMid + CATEGORY_SEP)).map((it) => {
        const parts = categoryOf(it).split(CATEGORY_SEP);
        return parts.length >= 3 ? parts.slice(0, 3).join(CATEGORY_SEP) : "";
      }).filter(Boolean))].sort()
    : [];
  const inCategory = (it: Item) => {
    const own = categoryOf(it);
    return category === "ALL" || own === category || own.startsWith(category + CATEGORY_SEP);
  };
  const isLow = (it: Item) => Boolean(levels.get(it.id)?.low);
  const isExpiring = (it: Item) => Boolean(it.expiresAt) && daysLeft(it.expiresAt!, today()) <= EXPIRY_WARN_DAYS;
  const shownItems = items.filter((it) => inCategory(it) && (!lowOnly || isLow(it)) && (!expiringOnly || isExpiring(it)));
  const expiringCount = items.filter(isExpiring).length;
  const stockOf = (it: Item) => it.stockLevels.reduce((a, l) => a + l.quantity, 0);
  const lowCount = items.filter(isLow).length;
  const stockValue = shownItems.reduce((sum, it) => sum + BigInt(it.costPrice) * BigInt(Math.max(0, stockOf(it))), 0n);
  const stockQty = shownItems.reduce((sum, it) => sum + Math.max(0, stockOf(it)), 0);
  const chosen = items.filter((it) => selected.has(it.id));
  const chosenWithStock = chosen.filter((it) => stockOf(it) > 0);

  return (
    <div className="mx-auto max-w-6xl space-y-1.5">
      <PageHeader
        title="Items"
        lead={
          <div className="flex w-full flex-nowrap items-center gap-1.5">
            {canStock && (
              <Select className="h-9! min-h-9! w-[5.25rem] shrink-0 truncate whitespace-nowrap px-1.5 py-1 text-xs! sm:w-36 sm:text-[13px]!" aria-label="View" value={view} onChange={(event) => setView(event.target.value as typeof view)}>
                <option value="items">Items</option>
                <option value="movements">Movements</option>
                <option value="transfers">Branch transfer</option>
                <option value="count">Stock count</option>
              </Select>
            )}
            {view === "items" && (
              <input placeholder={phoneShop ? "Search name, SKU, IMEI or barcode…" : "Search name, SKU or barcode…"} aria-label="Search" value={q} onChange={(event) => setQ(event.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2.5 text-sm! outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 max-md:focus:text-[16px]! dark:border-night-700 dark:bg-night-800 dark:focus:ring-brand-500/25" />
            )}
            {view === "items" && (canStock || lowCount > 0 || expiringCount > 0) && (
              <div className="flex shrink-0 items-center gap-1 text-[11px] text-gray-500 dark:text-zinc-400 sm:gap-2.5 sm:text-xs">
                {canStock && showCost && (
                  <span className="hidden whitespace-nowrap sm:inline">
                    <span className="hidden sm:inline">Value: </span><b className="tabular-nums text-gray-800 dark:text-zinc-200"><span className="sm:hidden">{fmtMoney(stockValue.toString(), "MMK").replace(/\s*MMK$/, "")}</span><span className="hidden sm:inline">{fmtMoney(stockValue.toString(), "MMK")}</span></b>
                  </span>
                )}
                {canStock && (
                  <span className="hidden whitespace-nowrap sm:inline">
                    <span className="hidden sm:inline">Stock Qty: </span><b className="tabular-nums text-gray-800 dark:text-zinc-200">{stockQty.toLocaleString("en-US")}</b>
                  </span>
                )}
                {lowCount > 0 && (
                  <button type="button" onClick={() => setLowOnly((v) => !v)} className={cn("inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-medium tabular-nums leading-snug sm:text-xs", lowOnly ? "bg-red-600 text-white" : "bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300")}>
                    {`${lowCount} low stock`}
                  </button>
                )}
                {expiringCount > 0 && (
                  <button type="button" onClick={() => setExpiringOnly((v) => !v)} className={cn("inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-medium tabular-nums leading-snug sm:text-xs", expiringOnly ? "bg-amber-600 text-white" : "bg-amber-100 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300")}>
                    {`${expiringCount} expiring`}
                  </button>
                )}
              </div>
            )}
          </div>
        }
      >
        {view === "items" && (
          <ActionsMenu options={[
            { value: "export", label: "Export CSV" },
            { value: "categories", label: "Categories & Units", hidden: !hasPerm("item.manage") },
            { value: "print", label: "Print by category", hidden: !hasPerm("item.manage"), disabled: shownItems.length === 0 },
            { value: "import", label: "Import CSV", hidden: !hasPerm("item.manage") },
          ]} onPick={(value) => {
            switch (value) {
              case "export": {
                const url = new URL("/api/v1/items/export", window.location.origin);
                if (category !== "ALL") url.searchParams.set("category", category);
                window.location.assign(url);
                break;
              }
              case "categories": setShowMeta(true); break;
              case "print": setLabelQty("1"); setLabelJob({ mode: "category" }); break;
              case "import": setShowImport(true); break;
            }
          }} />
        )}
        {view === "items" && hasPerm("item.manage") && (
          <Button onClick={() => { setForm(empty); setEditItem(null); setStickerOpen(null); setShowNew(true); }}>
            <Plus size={16} className="mr-1 inline" />New item
          </Button>
        )}
      </PageHeader>
      {view === "items" && hasPerm("item.manage") && <ProductImport open={showImport} onClose={() => setShowImport(false)} onDone={load} />}
      {view === "count" ? <StockCounts /> : view === "transfers" ? <StockTransfers /> : view === "movements" ? <StockMovements /> : (<>
      {!miniMart && q.trim() && [...levels.values()].some((l) => l.trackSerial) && <ImeiMatches query={q} />}

      {items.length > 0 && (
        <div className="flex flex-nowrap items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {["ALL", ...categories].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={cn(
                "flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium leading-snug",
                (c === "ALL" ? category === "ALL" : openMain === c)
                  ? "border-brand-600 bg-brand-600 text-white"
                  : "border-gray-200 bg-white text-gray-700 hover:border-brand-400 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200"
              )}
            >
              {c === "ALL" ? "All" : c === NONE ? "No category" : c}
              <span className={cn("rounded-full px-1 text-[11px] tabular-nums leading-snug", (c === "ALL" ? category === "ALL" : openMain === c) ? "bg-white/20" : "bg-gray-100 dark:bg-night-800")}>
                {c === "ALL" ? items.length : items.filter((it) => mainOf(it) === c).length}
              </span>
            </button>
          ))}
          {openMain && subChips.length > 0 && <span className="mx-0.5 h-4 w-px shrink-0 bg-gray-200 dark:bg-night-750" />}
          {openMain && subChips.length > 0 && [openMain, ...subChips].map((c) => (
            <button
              key={`sub-${c}`}
              type="button"
              onClick={() => setCategory(c)}
              className={cn(
                "flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium leading-snug",
                category === c
                  ? "border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-500/10 dark:text-brand-300"
                  : "border-gray-200 bg-white text-gray-600 hover:border-brand-400 dark:border-night-700 dark:bg-night-850 dark:text-zinc-300"
              )}
            >
              {c === openMain ? "All" : c.split(CATEGORY_SEP)[1]}
              <span className="tabular-nums text-gray-400">
                {c === openMain ? items.filter((it) => mainOf(it) === c).length : items.filter((it) => categoryOf(it) === c).length}
              </span>
            </button>
          ))}
          {openMid && thirdChips.length > 0 && <span className="mx-0.5 h-4 w-px shrink-0 bg-gray-200 dark:bg-night-750" />}
          {openMid && thirdChips.length > 0 && [openMid, ...thirdChips].map((c) => (
            <button
              key={`third-${c}`}
              type="button"
              onClick={() => setCategory(c)}
              className={cn(
                "flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium leading-snug",
                category === c
                  ? "border-brand-500 bg-brand-50 text-brand-700 dark:border-brand-400 dark:bg-brand-500/10 dark:text-brand-300"
                  : "border-gray-200 bg-white text-gray-600 hover:border-brand-400 dark:border-night-700 dark:bg-night-850 dark:text-zinc-300"
              )}
            >
              {c === openMid ? "All" : c.split(CATEGORY_SEP)[2]}
              <span className="tabular-nums text-gray-400">
                {c === openMid
                  ? items.filter((it) => categoryOf(it) === c || categoryOf(it).startsWith(c + CATEGORY_SEP)).length
                  : items.filter((it) => categoryOf(it) === c || categoryOf(it).startsWith(c + CATEGORY_SEP)).length}
              </span>
            </button>
          ))}
        </div>
      )}

      {hasPerm("item.manage") && shownItems.length > 0 && (
        <div className={cn(
          "sticky top-16 z-20 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs sm:px-3 sm:py-2 sm:text-sm",
          selected.size > 0
            ? "border-brand-300 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10"
            : "border-gray-200 bg-white dark:border-night-750 dark:bg-night-850"
        )}>
          <label className="flex min-h-9 cursor-pointer items-center gap-2 font-medium leading-snug">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={shownItems.every((it) => selected.has(it.id))}
              onChange={(e) => setSelected((current) => {
                // Adds or removes just the items shown, so picks from other categories stay.
                const next = new Set(current);
                for (const it of shownItems) {
                  if (e.target.checked) next.add(it.id); else next.delete(it.id);
                }
                return next;
              })}
            />
            {category === "ALL" ? "Select all" : `Select all in ${category === NONE ? "No category" : category}`}
            {selected.size > 0 && <span className="whitespace-nowrap tabular-nums text-brand-600 dark:text-brand-300">· {selected.size} selected</span>}
          </label>
          {selected.size > 0 && (
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setBulk("reprice")}>Reprice</Button>
              <Button size="sm" variant="danger" onClick={() => setBulk("delete")}>Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            </div>
          )}
        </div>
      )}

      {shownItems.length === 0 ? (
        <Card><Empty message="No items found" actionLabel={q.trim() || category !== "ALL" || lowOnly || expiringOnly ? "Clear filters" : hasPerm("item.manage") ? "New item" : undefined} onAction={() => { if (q.trim() || category !== "ALL" || lowOnly || expiringOnly) { setQ(""); setCategory("ALL"); setLowOnly(false); setExpiringOnly(false); } else { setForm(empty); setEditItem(null); setStickerOpen(null); setShowNew(true); } }} /></Card>
      ) : (
        <Paginated rows={groupByModel(shownItems, { groupSecondHand: true })} resetKey={[category, q]}>{(pageGroups) => (
        <Table grid dense headers={["", "Item", "Stock", "Category", "Unit", "Last purchase price", "Price", "SKU", ""]} rightAlign={[2, 5, 6]} csv={false}>
          {pageGroups.flatMap((g) => {
            // A model is one line, like any item; its variants open under it on View variants
            // (and while searching, so a match is never hidden).
            const many = g.items.length > 1;
            // A second-hand group stays open. Collapsing it was the row that hid each IMEI
            // and showed one mixed price for two different phones.
            const units = Boolean(g.separateUnits);
            const open = units || !many || openModels.has(g.key) || Boolean(q.trim());
            const stockAll = g.items.reduce((n, it) => n + it.stockLevels.reduce((a, l) => a + l.quantity, 0), 0);
            const range = (pick: (it: Item) => string) => {
              const v = g.items.map((it) => BigInt(pick(it)));
              const lo = v.reduce((a, b) => (b < a ? b : a));
              const hi = v.reduce((a, b) => (b > a ? b : a));
              return lo === hi ? fmtMoney(lo.toString()) : `${fmtMoney(lo.toString())} – ${fmtMoney(hi.toString())}`;
            };
            // A variant left at 0 is not priced yet. Leave it out so the row does not read "0 – 250,000".
            const sell = priceSpan(g.items.map((it) => BigInt(it.sellingPrice)));
            const sellText = sell.low === sell.high ? fmtMoney(sell.low.toString()) : `${fmtMoney(sell.low.toString())} – ${fmtMoney(sell.high.toString())}`;
            return [
            ...(many ? [(
              <tr key={g.key}>
                <td className="w-8 px-2 py-1.5" />
                <td className="max-w-[18rem] truncate px-2 py-1.5 font-semibold" title={g.model ?? undefined}>
                  {g.model}
                  <span className="ml-2 text-xs font-normal text-gray-500 dark:text-zinc-400">{`${g.items.length} variants`}</span>
                </td>
                <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{g.items.every((it) => it.trackStock === false) ? <UnlimitedPill /> : <QtyPill qty={stockAll} minStock={Math.max(...g.items.map((it) => it.minStock))} />}</td>
                <td className="px-2 py-1.5 text-xs">{catLabel(g.items[0].categoryId, g.items[0].category?.name) ?? "—"}</td>
                <td className="px-2 py-1.5 text-xs">{g.items[0].unit?.name ?? "—"}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{units ? "—" : showCost ? range(itemPurchasePrice) : "—"}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right font-medium tabular-nums">{units ? "—" : sellText}</td>
                <td className="px-2 py-1.5" />
                <td className="whitespace-nowrap px-2 py-1.5 text-right">
                  {!units && (
                    <Button size="sm" variant="secondary" onClick={() => setOpenModels((m) => { const n = new Set(m); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}>
                      {open ? "Hide variants" : "View variants"}
                    </Button>
                  )}
                </td>
              </tr>
            )] : []),
            ...(open ? g.items : []).flatMap((it) => {
            const qty = it.stockLevels.reduce((a, l) => a + l.quantity, 0);
            const inGroup = g.items.length > 1;
            const stockLevel = levels.get(it.id);
            return [(
              <tr key={it.id} className={cn(!it.active && "opacity-50", inGroup && "bg-gray-50/70 dark:bg-night-800/40", isLow(it) && "bg-red-50 dark:bg-red-500/10", selected.has(it.id) && "bg-brand-50 dark:bg-brand-500/10")}>
                <td className="w-8 px-2 py-1.5">
                  {hasPerm("item.manage") && (
                    <input type="checkbox" className="h-4 w-4" aria-label={`Select ${it.name}`} checked={selected.has(it.id)} onChange={() => toggle(it.id)} />
                  )}
                </td>
                <td className={cn("px-2 py-1.5 font-medium", inGroup && "pl-7")}>
                  <button
                    type="button"
                    aria-expanded={detailId === it.id}
                    title={it.name}
                    onClick={() => setDetailId((id) => (id === it.id ? null : it.id))}
                    className="flex max-w-[18rem] items-center gap-1.5 text-left hover:text-brand-600 dark:hover:text-brand-300"
                  >
                    <span className="min-w-0 truncate">{inGroup ? <><span className="tabular-nums text-gray-400">└ </span>{variantLabel(it)}</> : it.name}</span>
                    {it.expiresAt && <ExpiryPill expiresAt={it.expiresAt} />}
                    {!miniMart && it.trackSerial && <span className="shrink-0 whitespace-nowrap rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold leading-snug text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">IMEI</span>}
                  </button>
                  {!miniMart && conditionText(it) && <div className={cn("text-xs font-normal text-gray-500 dark:text-zinc-400", inGroup && "pl-3")}>{conditionText(it)}</div>}
                  {!miniMart && it.fitsModel && <div className={cn("text-xs font-normal text-brand-600 dark:text-brand-300", inGroup && "pl-3")}>{`For ${it.fitsModel}`}</div>}
                  {!miniMart && isStickerCategory(categoryPath(it.categoryId, it)) && (it.labelName || (it.compatibleModels && it.compatibleModels.length > 0)) && (
                    <div className={cn("text-xs font-normal text-gray-500 dark:text-zinc-400", inGroup && "pl-3")}>
                      {it.labelName && <div className="truncate">{it.labelName}</div>}
                      {it.compatibleModels && it.compatibleModels.length > 0 && <div className="truncate">{it.compatibleModels.join(" · ")}</div>}
                    </div>
                  )}
                </td>
                {/* Stock sits next to the name: it is what a shop checks first. */}
                <td className="px-2 py-1.5 text-right font-semibold tabular-nums">
                  {it.trackStock === false ? <UnlimitedPill /> : <QtyPill qty={qty} minStock={it.minStock} />}
                </td>
                <td className="px-2 py-1.5 text-xs">{catLabel(it.categoryId, it.category?.name) ?? "—"}</td>
                <td className="px-2 py-1.5 text-xs">{it.unit?.name ?? "—"}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{purchasePriceText(it)}</td>
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">{fmtMoney(it.sellingPrice)}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-xs text-gray-500 dark:text-zinc-400">{it.sku}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right">
                  <ActionsMenu compact options={[
                    { value: "history", label: "History" },
                    { value: "imei", label: `IMEI ${stockLevel?.imeiInStock ?? 0}/${stockLevel?.totalQty ?? 0}`, hidden: miniMart || !stockLevel?.trackSerial },
                    { value: "adjust", label: "Adjust", hidden: !canStock || !hasPerm("stock.adjust") || !stockLevel },
                    { value: "edit", label: "Edit", hidden: !hasPerm("item.manage") },
                    { value: "variant", label: "+ Variant", hidden: miniMart || !hasPerm("item.manage") || !(phoneShop ? isPhoneCategory(categoryPath(it.categoryId, it)) : it.model) },
                  ]} onPick={(value) => {
                    switch (value) {
                      case "history": router.push(`/items/${it.id}`); break;
                      case "imei": if (stockLevel) setImeiFor(stockLevel); break;
                      case "adjust": if (stockLevel) setAdjustFor(stockLevel); break;
                      case "edit": {
                        setForm({
                          name: it.name, sku: it.sku, barcode: it.barcode ?? "",
                          // Start from what the item has, or saving the edit would clear them.
                          categoryId: it.categoryId ?? "", unitId: it.unitId ?? "",
                          costPrice: moneyBox(it.costPrice),
                          sellingPrice: moneyBox(it.sellingPrice),
                          minStock: minStockBox(it.minStock),
                          trackSerial: false,
                          trackStock: it.trackStock !== false, openingStock: "",
                          model: it.model ?? "", variant: it.variant ?? "",
                          expiresAt: it.expiresAt?.slice(0, 10) ?? "",
                          condition: it.condition ?? "",
                          fitsModel: it.fitsModel ?? "",
                          labelName: it.labelName ?? "",
                          compatibleModels: (it.compatibleModels ?? []).join(", "),
                          extraBarcodes: (it.extraBarcodes ?? []).join(", "),
                          profitPct: marginPctOf(it.costPrice, it.sellingPrice),
                          batteryHealth: it.batteryHealth != null ? String(it.batteryHealth) : "",
                        });
                        setEditItem(it);
                        setStickerOpen(null);
                        setShowNew(true);
                        break;
                      }
                      case "variant": {
                        setForm({
                          ...empty,
                          categoryId: it.categoryId ?? "", unitId: it.unitId ?? "",
                          costPrice: moneyBox(it.costPrice),
                          sellingPrice: moneyBox(it.sellingPrice),
                          profitPct: marginPctOf(it.costPrice, it.sellingPrice),
                          minStock: minStockBox(it.minStock),
                          trackSerial: false,
                          trackStock: it.trackStock !== false,
                          model: it.model || it.name,
                        });
                        setEditItem(null);
                        setVariantOf(it);
                        setStickerOpen(null);
                        setShowNew(true);
                        break;
                      }
                    }
                  }} />
                </td>
              </tr>
            ), ...(detailId === it.id ? [(
              <tr key={`${it.id}-detail`} className="bg-brand-50/40 dark:bg-brand-500/10">
                <td />
                <td colSpan={8} className="px-3 pb-2 pt-1 text-sm">
                  <div className="whitespace-normal break-words font-medium">{it.name}</div>
                  <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600 dark:text-zinc-400">
                    <span>{`SKU ${it.sku}`}</span>
                    <span>{`Barcode ${stickerCode(it)}`}</span>
                    <span>{`Category ${catLabel(it.categoryId, it.category?.name) ?? "—"}`}</span>
                    <span><span>Last purchase price</span> {purchasePriceText(it)} · <span>Price</span> {fmtMoney(it.sellingPrice)}</span>
                    {it.trackStock !== false && <span>{`Min stock ${it.minStock}`}</span>}
                    {it.expiresAt && <span>{`Expires ${it.expiresAt.slice(0, 10)}`}</span>}
                    {it.stockLevels.length > 1 && it.stockLevels.map((l) => (
                      <span key={l.branchId}>{`${branches.find((b) => b.id === l.branchId)?.name ?? "Branch"}: ${l.quantity}`}</span>
                    ))}
                    <Link href={`/items/${it.id}`} className="inline-flex min-h-9 items-center font-medium text-brand-600 dark:text-brand-300 hover:underline">Stock Movement History</Link>
                    <button type="button" className="inline-flex min-h-9 items-center font-medium text-brand-600 dark:text-brand-300 hover:underline" onClick={() => { setLabelQty("1"); setLabelJob({ mode: "item", itemId: it.id }); }}>Print label</button>
                  </div>
                </td>
              </tr>
            )] : [])];
          }),
          ];
          })}
        </Table>
        )}</Paginated>
      )}
      </>)}

      {adjustFor && <StockAdjustModal key={adjustFor.itemId} target={adjustFor} onClose={() => setAdjustFor(null)} onDone={load} />}
      {imeiFor && (
        <ImeiListModal
          item={imeiFor}
          branchId={defaultBranchId || branches[0]?.id || ""}
          stockQty={imeiFor.byBranch.find((b) => b.branchId === (defaultBranchId || branches[0]?.id))?.quantity ?? 0}
          canAdjust={hasPerm("stock.adjust")}
          onClose={() => setImeiFor(null)}
          onChanged={load}
        />
      )}

      <Modal open={showNew} onClose={() => { setShowNew(false); setEditItem(null); setVariantOf(null); setNewCat(null); setThirdOpenFor(null); setStickerOpen(null); }} title={editItem ? `Edit ${editItem.name}` : variantOf ? `New variant of ${form.model}` : "New item"} footer={<>
          <Button variant="secondary" onClick={() => { setShowNew(false); setEditItem(null); setThirdOpenFor(null); setStickerOpen(null); }}>Cancel</Button>
          <Button onClick={save} disabled={busy || !form.name}>{editItem ? "Save changes" : "Create item"}</Button>
        </>}>
        <div className="space-y-2">
          {/* Category, then one of its sub-categories (Spare Parts › LCD) when it has any, and the unit. */}
          {(() => {
            const chainOf = (id: string) => {
              const out: { id: string; parentId?: string | null }[] = [];
              const seen = new Set<string>();
              let cur = meta.categories.find((c) => c.id === id);
              while (cur && !seen.has(cur.id)) {
                seen.add(cur.id);
                out.push(cur);
                const parentId = cur.parentId;
                cur = parentId ? meta.categories.find((c) => c.id === parentId) : undefined;
              }
              return out.reverse();
            };
            const chain = form.categoryId ? chainOf(form.categoryId) : [];
            const rootId = chain[0]?.id ?? "";
            const level2 = chain[1];
            const level3 = chain[2];
            const childrenOf = (id: string) => meta.categories.filter((c) => c.parentId === id).sort((a, b) => a.name.localeCompare(b.name));
            const subs = rootId ? childrenOf(rootId) : [];
            const thirds = level2 ? childrenOf(level2.id) : [];
            const choose = (id: string) => {
              // IMEI tracking is never auto-checked: only the user ticks it.
              setForm({ ...form, categoryId: id });
            };
            const canAdd = hasPerm("item.manage");
            // The sub-category picker shows once a main is picked: to choose one, or add the first.
            // Phone › New and Phone › Second both open one more level (a brand under either).
            const showSubs = Boolean(rootId) && (subs.length > 0 || canAdd);
            const thirdAvailable = Boolean(level2) && (thirds.length > 0 || canAdd);
            // Shown only when the item already sits at the third level, or + was tapped.
            const showThird = thirdAvailable && (Boolean(level3) || thirdOpenFor === level2?.id);
            const saveNew = async () => {
              if (!newCat?.name.trim()) return;
              setAddingCat(true);
              try {
                const made = await api<{ id: string; name: string; parentId?: string | null }>("/api/v1/item-meta", {
                  method: "POST", body: { kind: "category", name: newCat.name.trim(), ...(newCat.parentId ? { parentId: newCat.parentId } : {}) },
                });
                const fresh = await api<Meta>("/api/v1/item-meta");
                setMeta(fresh);
                const pathNames: string[] = [];
                const seen = new Set<string>();
                let cur = fresh.categories.find((c) => c.id === made.id);
                while (cur && !seen.has(cur.id)) {
                  seen.add(cur.id);
                  pathNames.push(cur.name);
                  const parentId = cur.parentId;
                  cur = parentId ? fresh.categories.find((c) => c.id === parentId) : undefined;
                }
                void pathNames;
                setForm((f) => ({ ...f, categoryId: made.id }));
                push(newCat.parentId ? "Sub-category added" : "Category added");
                setNewCat(null);
              } catch (e) {
                push(e instanceof Error ? e.message : "Failed", "error");
              } finally {
                setAddingCat(false);
              }
            };
            return (
              <>
              <div className={cn("grid items-end gap-2", showThird ? "grid-cols-2 sm:grid-cols-4" : thirdAvailable ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,0.7fr)]" : showSubs ? "grid-cols-3" : "grid-cols-2")}>
                <Select label="Category" value={rootId} onChange={(e) => {
                  if (e.target.value === "__new__") { setNewCat({ parentId: null, name: "" }); return; }
                  setNewCat(null);
                  choose(e.target.value);
                }}>
                  <option value="">—</option>
                  {meta.categories.filter((c) => !c.parentId).sort((a, b) => a.name.localeCompare(b.name))
                    .map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  {canAdd && <option value="__new__">+ New category</option>}
                </Select>
                {showSubs && (
                  <Select label="Sub-category" value={level2?.id ?? ""} onChange={(e) => {
                    if (e.target.value === "__new__") { setNewCat({ parentId: rootId, name: "" }); return; }
                    setNewCat(null);
                    choose(e.target.value || rootId);
                  }}>
                    <option value="">—</option>
                    {subs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    {canAdd && <option value="__new__">+ New sub-category</option>}
                  </Select>
                )}
                {thirdAvailable && !showThird && level2 && (
                  <button
                    type="button"
                    onClick={() => setThirdOpenFor(level2.id)}
                    title="Show sub-category"
                    aria-label="Show sub-category"
                    className="flex h-10 w-9 items-center justify-center rounded-lg border border-gray-300 text-base leading-none text-gray-500 hover:bg-gray-50 hover:text-gray-700 dark:border-night-700 dark:text-zinc-400 dark:hover:bg-night-800 dark:hover:text-zinc-100"
                  >
                    +
                  </button>
                )}
                {showThird && level2 && (
                  <Select label="Sub-category" value={level3?.id ?? ""} onChange={(e) => {
                    setThirdOpenFor(level2.id);
                    if (e.target.value === "__new__") { setNewCat({ parentId: level2.id, name: "" }); return; }
                    setNewCat(null);
                    choose(e.target.value || level2.id);
                  }}>
                    <option value="">—</option>
                    {thirds.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    {canAdd && <option value="__new__">+ New sub-category</option>}
                  </Select>
                )}
                <Select label="Unit" value={form.unitId} onChange={(e) => setForm({ ...form, unitId: e.target.value })}>
                  <option value="">—</option>
                  {meta.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              </div>
              {newCat && (
                <div className="flex items-end gap-2 rounded-lg border border-brand-200 bg-brand-50/50 p-2 dark:border-brand-500/30 dark:bg-brand-500/10">
                  <div className="min-w-0 flex-1">
                    <Input
                      autoFocus
                      label={newCat.parentId ? `New sub-category under ${catLabel(newCat.parentId)}` : "New main category"}
                      value={newCat.name}
                      onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void saveNew(); } if (e.key === "Escape") setNewCat(null); }}
                    />
                  </div>
                  <Button variant="secondary" onClick={() => setNewCat(null)}>Cancel</Button>
                  <Button onClick={() => void saveNew()} disabled={addingCat || !newCat.name.trim()}>Add</Button>
                </div>
              )}
              </>
            );
          })()}
          {/* Model and variant come after the category: in a phone shop for a handset,
              new or second-hand. The list splits Phone › Second by storage and colour too. */}
          {!miniMart && (form.model || (form.categoryId && (!phoneShop || isPhoneCategory(categoryPath(form.categoryId, editItem))))) && (
            <>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                label="Model (groups variants)"
                value={form.model}
                placeholder={phoneShop ? "iPhone 13" : "Coca Cola"}
                onChange={(e) => {
                  const model = e.target.value;
                  const auto = !form.name || form.name === variantName(form.model, form.variant);
                  setForm({ ...form, model, ...(auto ? { name: variantName(model, form.variant) } : {}) });
                }}
              />
              <Input
                label="Variant"
                value={form.variant}
                placeholder={phoneShop ? "128GB · Blue" : "330ml"}
                autoFocus={Boolean(variantOf)}
                disabled={!form.model}
                onChange={(e) => {
                  const variant = e.target.value;
                  const auto = !form.name || form.name === variantName(form.model, form.variant);
                  setForm({ ...form, variant, ...(auto ? { name: variantName(form.model, variant) } : {}) });
                }}
              />
            </div>
            </>
          )}
          {!miniMart && form.categoryId && isCoverCategory(catLabel(form.categoryId)) && (
            <Input label="Fits phone" value={form.fitsModel} placeholder="iPhone 15" onChange={(e) => setForm({ ...form, fitsModel: e.target.value })} />
          )}
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onBlur={() => setForm((f) => ({ ...f, name: correctProductName(f.name, phoneShop) }))} />
          {!miniMart && (isSecondHandPhone(catLabel(form.categoryId)) || form.condition || form.batteryHealth) && (
            // A second-hand phone: what a buyer asks first.
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <Input label="Condition" list="phone-conditions" value={form.condition} placeholder="Like new, small scratches…"
                  onChange={(e) => setForm({ ...form, condition: e.target.value })} />
                <datalist id="phone-conditions">{PHONE_CONDITIONS.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
              <Input label="Battery health (%)" type="number" inputMode="numeric" min={0} max={100} placeholder="e.g. 87"
                value={form.batteryHealth} onChange={(e) => setForm({ ...form, batteryHealth: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
            </div>
          )}
          {form.categoryId && isMarginPriced(catLabel(form.categoryId)) ? (
            // A cover / jelly / glass cost is often not known: type the selling price and the profit % and
            // the cost fills in (profit is a share of the selling price). Typing the cost
            // directly is fine too — then the profit % just shows what it works out to.
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input label="Selling price" value={form.sellingPrice} placeholder="0" inputMode="decimal"
                  onChange={(e) => { const sellingPrice = e.target.value; setForm((f) => ({ ...f, sellingPrice, ...(f.profitPct !== "" ? { costPrice: costForMargin(sellingPrice, f.profitPct) } : {}) })); }} />
                <Input label="Profit %" value={form.profitPct} placeholder="0" inputMode="numeric"
                  onChange={(e) => { const profitPct = e.target.value.replace(/[^\d]/g, "").slice(0, 3); setForm((f) => ({ ...f, profitPct, ...(profitPct !== "" ? { costPrice: costForMargin(f.sellingPrice, profitPct) } : {}) })); }} />
                <Input label="Cost price" value={form.costPrice} placeholder="0" inputMode="decimal"
                  onChange={(e) => { const costPrice = e.target.value; setForm((f) => ({ ...f, costPrice, profitPct: marginPctOf(costPrice, f.sellingPrice) })); }} />
              </div>
              {form.trackStock && (
                <Input label="Min stock" type="number" min={0} inputMode="numeric" value={form.minStock} placeholder="0" onChange={(e) => setForm({ ...form, minStock: e.target.value })} />
              )}
            </>
          ) : (
            <div className={cn("grid gap-2", form.trackStock ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
              <Input label="Cost price" value={form.costPrice} placeholder="0" onChange={(e) => setForm({ ...form, costPrice: e.target.value })} inputMode="decimal" />
              <Input label="Selling price" value={form.sellingPrice} placeholder="0" onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })} inputMode="decimal" />
              {form.trackStock && <Input label="Min stock" type="number" min={0} inputMode="numeric" value={form.minStock} placeholder="0" onChange={(e) => setForm({ ...form, minStock: e.target.value })} />}
            </div>
          )}
          {!editItem && form.trackStock && !form.trackSerial && (
            <Input label="အစလက်ကျန် (ရောင်းရန် အသင့်)" type="number" min={0} inputMode="numeric" value={form.openingStock} placeholder="0" onChange={(e) => setForm({ ...form, openingStock: e.target.value })} />
          )}
          {/* Best before: a mini mart's food, drinks and medicine. */}
          {(!phoneShop || form.expiresAt) && (
            <Input label="Expiry date (optional)" type="date" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
          )}
          <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-gray-200 p-2.5 text-sm leading-snug dark:border-night-700">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={!form.trackStock}
              onChange={(e) => setForm({ ...form, trackStock: !e.target.checked, ...(e.target.checked ? { trackSerial: false, minStock: "" } : {}) })}
            />
            <span>
              <span className="font-medium">No track stock</span>
              <span className="block text-xs text-gray-500 dark:text-zinc-400">Unlimited quantity: it can always be sold, and no stock is counted. For services, fees and the like.</span>
            </span>
          </label>
          {!miniMart && form.trackStock && (phoneShop || form.trackSerial) && <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-gray-200 p-2.5 text-sm leading-snug dark:border-night-700">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={form.trackSerial} onChange={(e) => setForm({ ...form, trackSerial: e.target.checked })} />
            <span>
              <span className="font-medium">Track IMEI / serial</span>
              <span className="block text-xs text-gray-500 dark:text-zinc-400">Each phone has its own IMEI: entered when bought, picked when sold, and searchable.</span>
            </span>
          </label>}
          {/* Optional: an SKU is made from the name when left empty. */}
          <div className="space-y-2 border-t border-gray-200 pt-3 dark:border-night-700">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-zinc-400">Optional</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                label="SKU"
                value={form.sku}
                disabled={!!editItem}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                placeholder={editItem ? "" : "Made from the name"}
              />
              <BarcodeInput
                label="Barcode"
                placeholder="Auto if left empty"
                value={form.barcode}
                onChange={(barcode) => setForm({ ...form, barcode })}
              />
            </div>
            {!miniMart && isStickerCategory(catLabel(form.categoryId)) && (() => {
              const hasStickerValue = Boolean(form.labelName.trim() || form.compatibleModels.trim() || form.extraBarcodes.trim());
              const open = stickerOpen ?? hasStickerValue;
              return (
                <div className="rounded-lg border border-gray-200 dark:border-night-700">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setStickerOpen(!open)}
                    className="flex min-h-10 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium text-gray-700 dark:text-zinc-200"
                  >
                    <span>Sticker / models / barcodes</span>
                    <ChevronDown size={16} className={cn("shrink-0 text-gray-400 transition-transform", open && "rotate-180")} />
                  </button>
                  {open && (
                    <div className="space-y-2 border-t border-gray-200 px-3 py-2.5 dark:border-night-700">
                      <div>
                        <Input
                          label="Label name"
                          value={form.labelName}
                          placeholder="Oppo F19 / Reno 4 (TL BLACK TFT)"
                          onChange={(e) => setForm({ ...form, labelName: e.target.value })}
                        />
                        <p className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400">Printed on the sticker instead of the long name.</p>
                      </div>
                      <div>
                        <Input
                          label="Compatible models"
                          value={form.compatibleModels}
                          placeholder="Oppo F19, F19S, F21 Pro 5G, Reno 4, Realme 8 Pro"
                          onChange={(e) => setForm({ ...form, compatibleModels: e.target.value })}
                        />
                        <p className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400">Searchable by any of these models.</p>
                      </div>
                      <div>
                        <Input
                          label="More barcodes"
                          value={form.extraBarcodes}
                          placeholder="Old barcodes, comma-separated"
                          onChange={(e) => setForm({ ...form, extraBarcodes: e.target.value })}
                        />
                        <p className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400">Scanning any of them takes this stock.</p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </Modal>

      <Modal open={bulk === "delete"} onClose={() => setBulk(null)} title={`Delete ${selected.size} item(s)`} footer={<>
          <Button variant="secondary" onClick={() => setBulk(null)}>Cancel</Button>
          <Button variant="danger" onClick={runBulk} disabled={busy || selected.size === 0 || chosenWithStock.length > 0}>
            {busy ? "Deleting…" : `Delete ${selected.size}`}
          </Button>
        </>}>
        <div className="space-y-2">
          <p className="text-sm text-gray-600 dark:text-zinc-300">
            These items will be removed from the item list and the POS. Past sales and purchases keep them. This is logged.
          </p>
          {chosenWithStock.length > 0 && (
            <div className="space-y-2 rounded-lg bg-amber-50 px-3 py-1.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              <p>
                {`${chosenWithStock.length} item(s) still have stock and cannot be deleted. Sell them or adjust their stock to 0 first.`}
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setSelected((current) => {
                  const next = new Set(current);
                  for (const it of chosenWithStock) next.delete(it.id);
                  return next;
                })}
              >
                Deselect items with stock
              </Button>
            </div>
          )}
          <ul className="max-h-48 space-y-0.5 overflow-y-auto text-sm">
            {chosen.map((it) => {
              const qty = stockOf(it);
              return (
                <li key={it.id} className="flex justify-between gap-3">
                  <span className={cn(qty > 0 && "text-gray-400 line-through")}>{it.name}</span>
                  {qty > 0 && <span className="shrink-0 whitespace-nowrap text-xs font-medium tabular-nums text-amber-600 dark:text-amber-400">stock {qty}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      </Modal>

      <Modal open={bulk === "reprice"} onClose={() => setBulk(null)} title={`Reprice ${selected.size} item(s)`} wide footer={<>
          <Button variant="secondary" onClick={() => setBulk(null)}>Cancel</Button>
          <Button onClick={runBulk} disabled={busy || Boolean(ruleProblem)}>{busy ? "Saving…" : `Apply to ${selected.size}`}</Button>
        </>}>
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-4">
            <Select label="Change by" value={rule.mode} onChange={(e) => setRule({ ...rule, mode: e.target.value as RepriceMode })}>
              <option value="percent">By percent (%)</option>
              <option value="amount">By amount (MMK)</option>
              <option value="set">Set one price</option>
            </Select>
            {rule.mode !== "set" && (
              <Select label="Raise or lower" value={rule.direction} onChange={(e) => setRule({ ...rule, direction: e.target.value as RepriceDirection })}>
                <option value="down">Discount (lower)</option>
                <option value="up">Increase (raise)</option>
              </Select>
            )}
            <Input
              label={rule.mode === "percent" ? "Percent" : rule.mode === "amount" ? "Amount (MMK)" : "New price (MMK)"}
              value={rule.value}
              inputMode="decimal"
              onChange={(e) => setRule({ ...rule, value: e.target.value })}
              placeholder={rule.mode === "percent" ? "10" : "1000"}
            />
            <Select label="Round to" value={rule.roundTo} onChange={(e) => setRule({ ...rule, roundTo: e.target.value })}>
              <option value="0">No rounding</option>
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="500">500</option>
              <option value="1000">1,000</option>
            </Select>
          </div>
          {ruleProblem ? (
            <p className="text-sm text-gray-500 dark:text-zinc-400">{ruleProblem}</p>
          ) : (
            (() => {
              const rows = items.filter((it) => selected.has(it.id)).map((it) => {
                const next = repriced(BigInt(it.sellingPrice), parsedRule);
                return { it, next, belowCost: next < BigInt(it.costPrice) };
              });
              const below = rows.filter((r) => r.belowCost).length;
              return (
                <>
                  {below > 0 && (
                    <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                      {`${below} item(s) would sell below cost.`}
                    </p>
                  )}
                  <div className="max-h-64 overflow-y-auto">
                    <Table headers={["Item", "Cost", "Price now", "New price"]} rightAlign={[1, 2, 3]}>
                      {rows.map(({ it, next, belowCost }) => (
                        <tr key={it.id}>
                          <td className="px-3 py-1.5">{it.name}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-gray-500 dark:text-zinc-400">{fmtMoney(it.costPrice)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(it.sellingPrice)}</td>
                          <td className={cn("px-3 py-1.5 text-right font-semibold tabular-nums", belowCost ? "text-red-600 dark:text-red-400" : "text-brand-600 dark:text-brand-300")}>
                            {fmtMoney(next.toString())}
                          </td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                </>
              );
            })()
          )}
        </div>
      </Modal>

      <CategoryManager open={showMeta} onClose={() => setShowMeta(false)} categories={meta.categories} units={meta.units} onChanged={load} />

      {(() => {
        const one = labelJob?.mode === "item" ? items.find((it) => it.id === labelJob.itemId) ?? null : null;
        const batch = labelJob?.mode === "category" ? shownItems : one ? [one] : [];
        const copies = labelCopies(labelQty);
        const stickerOf = (it: Item) => ({ id: it.id, name: it.name, labelName: it.labelName, barcode: it.barcode, extraBarcodes: it.extraBarcodes, sku: it.sku, imeis: it.trackSerial ? it.imeis : undefined, sellingPrice: it.sellingPrice });
        const total = stickerRows(batch.map(stickerOf)).length * copies;
        const where = labelJob?.mode === "category" ? (category === "ALL" ? "All" : category) : one ? stickerName(one) : "";
        return (
          <Modal
            open={labelJob !== null}
            onClose={() => setLabelJob(null)}
            title={labelJob?.mode === "category" ? "Print by category" : "Print label"}
            footer={
              <>
                <Button variant="secondary" onClick={() => setLabelJob(null)}>Cancel</Button>
                <Button
                  disabled={batch.length === 0}
                  onClick={() => {
                    void printStickers(
                      batch.map(stickerOf),
                      { sizeId: labelSizeId, copies: labelQty, currency, calibration },
                    ).then(() => setLabelJob(null)).catch((e) => push(e instanceof Error ? e.message : "Failed", "error"));
                  }}
                >
                  Print
                </Button>
              </>
            }
          >
            <div className="space-y-3">
              <p className="text-sm font-medium">{where}</p>
              <p className="text-sm text-gray-500 dark:text-zinc-400">{`${batch.length} item(s) · ${total} label(s)`}</p>
              <Select label="Label size" value={labelSizeId} onChange={(e) => { setLabelSizeId(e.target.value); window.localStorage.setItem("mahar-label-size", e.target.value); }}>
                {LABEL_SIZES.map((s) => (
                  <option key={s.id} value={s.id}>{`${s.widthMm} × ${s.heightMm} mm`}</option>
                ))}
              </Select>
              <Input
                label="How many"
                type="number"
                min={1}
                max={50}
                inputMode="numeric"
                value={labelQty}
                onChange={(e) => setLabelQty(e.target.value.replace(/\D/g, "").slice(0, 2))}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input label="Gap (mm)" type="number" step="0.5" min={0} max={10} inputMode="decimal" value={labelGap}
                  onChange={(e) => { setLabelGap(e.target.value); saveLabelCalibration(labelCalibration({ gapMm: e.target.value, offsetMm: labelOffset })); }} />
                <Input label="Offset (mm)" type="number" step="0.5" min={-10} max={10} inputMode="decimal" value={labelOffset}
                  onChange={(e) => { setLabelOffset(e.target.value); saveLabelCalibration(labelCalibration({ gapMm: labelGap, offsetMm: e.target.value })); }} />
              </div>
              <p className="text-xs text-gray-500 dark:text-zinc-400">{"Gap is the space between labels. Offset moves print up (-) or down (+) so it lands on the label. Saved on this device."}</p>
              <Button variant="secondary" className="w-full" onClick={() => {
                void printStickers([{ name: "TEST LABEL", barcode: "123456789012", sellingPrice: "100000" }],
                  { sizeId: labelSizeId, copies: 1, currency, calibration })
                  .catch((e) => push(e instanceof Error ? e.message : "Failed", "error"));
              }}>Print test label</Button>
              {batch[0] && (() => { const size = labelSizeOf(labelSizeId); return (
                <div className="flex justify-center">
                  <iframe title="Label preview" srcDoc={itemLabelsHtml([stickerRows([stickerOf(batch[0])])[0]], { sizeId: labelSizeId, copies: 1, autoPrint: false, currency, offsetMm: calibration.offsetMm })}
                    style={{ width: `${size.widthMm}mm`, height: `${size.heightMm}mm` }}
                    className="rounded border border-gray-300 bg-white dark:border-zinc-700" />
                </div> ); })()}
              <p className="text-xs text-gray-500 dark:text-zinc-400">Copies of each label. Name, price and barcode are printed; a phone prints one label per IMEI, and an item with no barcode gets an auto barcode.</p>
            </div>
          </Modal>
        );
      })()}
    </div>
  );
}
