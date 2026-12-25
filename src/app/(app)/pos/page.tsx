"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Camera, CheckCircle2, Minus, Plus, Printer, Search, ShieldCheck, Trash2, ShoppingCart, X } from "lucide-react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { categoryChoices, inCategoryChoice } from "@/lib/categoryChoice";
import { Button, Input, Modal, Select, Spinner, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { playBeep, playSuccess } from "@/lib/sound";
import { SaleReceipt, type ReceiptData } from "@/components/SaleReceipt";
import { ProductKindIcon } from "@/components/ProductKindIcon";
import { WarrantyCardDialog, warrantyLines } from "@/components/WarrantyCard";
import {
  DEFAULT_WARRANTY, WARRANTY_SETTING, parseWarrantySettings, phoneCondition, warrantyOptionsFor,
  warrantyUntil, type WarrantyOption, type WarrantySettings,
} from "@/lib/warranty";
import { BarcodeScannerModal, scanningSupported } from "@/components/BarcodeScanner";
import { printSaleReceipt } from "@/lib/slipPrint";
import { PageActions, PageHeader } from "@/components/PageHeader";
import { useLanguage } from "@/components/LanguageProvider";
import { BrandChip } from "@/components/BrandChip";
import { RepairHandBack, type HandBackJob } from "@/components/RepairHandBack";
import { groupByModel, priceSpan, variantLabel, type ModelGroup } from "@/lib/variants";
import { isNetworkError, useNetMode } from "@/lib/netMode";
import { enqueueSale } from "@/lib/offlineSales";
import { posDataUrls } from "@/lib/posData";
import { businessDateOf } from "@/lib/dates";
import { NetModeBar } from "@/components/NetModeBar";
import { findItemByCode, itemMatchesQuery } from "@/lib/itemMaster";
import { isCoverCategory, isPhoneCategory } from "@/lib/itemCategoryPresets";
import { POS_TOPUP_CATEGORY, posTopupCards, type PosTopupCard } from "@/lib/posTopup";
import {
  DEFAULT_TAX_SETTINGS, TAX_SETTINGS_KEY, computeTax, parseTaxSettings, type TaxSettings,
} from "@/lib/tax";

interface Item {
  id: string; name: string; sku: string; barcode?: string;
  labelName?: string | null; compatibleModels?: string[]; extraBarcodes?: string[];
  sellingPrice: string; stockLevels: { branchId: string; quantity: number }[];
  category?: { name: string; parentName?: string | null }; unit?: { name: string };
  /** One IMEI per unit: picked at the till, one line per phone model. */
  trackSerial?: boolean;
  /** False: unlimited quantity. */
  trackStock?: boolean;
  /** Variants: items of one model share a tile, and the variant is picked from it. */
  model?: string | null; variant?: string | null;
  /** A second-hand phone: its condition and battery health (%). */
  condition?: string | null; batteryHealth?: number | null;
}
/** "Good · Battery 87%", what a buyer of a second-hand phone asks first. */
const conditionText = (it: { condition?: string | null; batteryHealth?: number | null }) =>
  [it.condition, it.batteryHealth != null ? `Battery ${it.batteryHealth}%` : ""].filter(Boolean).join(" · ");

/** FOC is offered only on accessories (Accessories / Accessory, any case), sub-categories too:
 *  an item under Accessories › Case has "Case" as its category and Accessories as the parent. */
const isAccessory = (item: Item) => /acc?ess?or/i.test(`${item.category?.parentName ?? ""} ${item.category?.name ?? ""}`);
/** A phone cover / case: sold for a particular phone, so the till asks which (optional, for
 *  a later "which model sells best" report). Matched by category or the item's own name. */
const isCover = (item: Item) => isCoverCategory(`${item.category?.parentName ?? ""} ${item.category?.name ?? ""} ${item.name}`);

interface Wallet { id: string; name: string; currency: string; currentBalance: string; logoUrl?: string | null; color?: string | null }
interface Contact { id: string; name: string; type: string; address?: string | null }
/** warranty is set only for phones marked new or second-hand; null means none was offered. */
/** imeis: for an IMEI-tracked item, the phones being sold; quantity is their count. */
/** foc: a free gift with the sale (charger, case, glass…): sold at 0, still leaves stock,
 *  its cost counts against the sale's profit. listPrice is the price to go back to. */
/** outside: goods the shop does not stock, fetched from another shop for this sale at its
 *  best price (cost). Its item is made up here (id "outside:…") and on the server. */
interface CartTopup { billerId: string; billerName: string; amount: number; sellPercent: number; onHand: number | null }
interface CartLine { item: Item; quantity: number; unitPrice: number; warranty?: WarrantyOption | null; note?: string; imeis?: string[]; foc?: boolean; listPrice?: number; outside?: { cost: number; kind?: OutsideKind }; topup?: CartTopup }
/** offline: kept on this device, to be sent later; txnNo is then the device's own number. */
interface SaleResult { id: string; txnNo: string; total: string; profit: string; offline?: boolean }
/** An Online Shop order being rung up: Online Shop → Orders puts it in the draft. */
interface OnlineOrderRef { id: string; orderNo: string; customerName: string; customerPhone: string }
type DraftLine = { itemId: string; quantity: number; unitPrice: number; warranty?: WarrantyOption | null; note?: string; imeis?: string[]; foc?: boolean; listPrice?: number; outside?: { name: string; cost: number; kind?: OutsideKind }; topup?: CartTopup };
/** One held sale: its lines and every payment choice made for it. */
interface PosCart {
  /** "1".."4": the tab number, reused when a cart is closed and another opened. */
  id: string;
  lines: CartLine[];
  discount: string;
  walletId: string;
  splitOn: boolean;
  wallet2Id: string;
  splitAmount: string;
  customerId: string;
  payMode: "full" | "credit" | "partial";
  partialAmount: string;
  cashReceived: string;
  onlineOrder: OnlineOrderRef | null;
  /** အခွန် on this sale; only shown when tax is enabled in Settings, default on. */
  applyTax: boolean;
  outsideMode: "PAID" | "OWE";
  outsideWalletId: string;
  outsideShop: string;
}
const MAX_CARTS = 4;
const emptyCart = (id: string, walletId = ""): PosCart => ({
  id, lines: [], discount: "0", walletId, splitOn: false, wallet2Id: "", splitAmount: "",
  customerId: "", payMode: "full", partialAmount: "", cashReceived: "", onlineOrder: null, applyTax: true,
  outsideMode: "PAID", outsideWalletId: "", outsideShop: "",
});
/** A cart as kept on this device. The old single-cart draft is this shape at the top
 *  level (no carts list); it migrates to cart ၁ on first read. */
interface DraftCart extends Omit<PosCart, "lines"> { lines: DraftLine[] }
interface Draft {
  savedAt: number;
  version?: 2;
  activeCartId?: string;
  carts?: DraftCart[];
  // Old single-cart fields, read only for migration.
  lines?: DraftLine[];
  discount?: string;
  walletId?: string;
  customerId?: string;
  payMode?: "full" | "credit" | "partial";
  partialAmount?: string;
  cashReceived?: string;
  onlineOrder?: OnlineOrderRef | null;
  applyTax?: boolean;
}

const DRAFT_LIFETIME = 12 * 60 * 60 * 1000;

/** What an outside item is: a new or second-hand phone gets the warranty picker and card,
 *  like a phone from the shelf; anything else gets neither. */
type OutsideKind = "" | "NEW" | "SECOND";
const OUTSIDE_CATEGORY: Record<OutsideKind, string | undefined> = { "": undefined, NEW: "Phone New", SECOND: "Phone Second" };

/** A made-up item for goods fetched from another shop: no stock; a phone category only when it is a phone. */
function outsideItemOf(name: string, kind: OutsideKind = ""): Item {
  const category = OUTSIDE_CATEGORY[kind];
  return {
    id: `outside:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, sku: "", sellingPrice: "0", stockLevels: [],
    ...(category ? { category: { name: category } } : {}),
  };
}

const stockLabel = (left: number) => (left === Infinity ? "Unlimited" : `stock ${left}`);

function topupItemOf(card: CartTopup): Item {
  return {
    id: `topup:${card.billerId}:${card.amount}`,
    name: `${card.billerName} ${card.amount.toLocaleString("en-US")}`,
    sku: "",
    sellingPrice: "0",
    stockLevels: [],
    trackStock: false,
    category: { name: POS_TOPUP_CATEGORY },
  };
}

function readAmount(value: string) {
  return parseFloat(value.replace(/,/g, "")) || 0;
}

/** Tax on a taxable amount in kyat (this page counts in kyat, the server in minor
 *  units): EXCLUSIVE adds the tax on top, INCLUSIVE leaves the total as it is and
 *  only reports the tax inside it. No tax (disabled or turned off for the sale)
 *  leaves the amount untouched. */
function taxTotals(taxable: number, settings: TaxSettings, apply: boolean) {
  if (!settings.enabled || !apply) return { taxAmount: 0, total: taxable };
  const { taxAmount, total } = computeTax(BigInt(Math.round(taxable * 100)), settings);
  return { taxAmount: Number(taxAmount) / 100, total: Number(total) / 100 };
}

function cashSuggestions(total: number) {
  if (total <= 0) return [];
  const steps = [1000, 5000, 10000, 50000, 100000];
  return [...new Set([total, ...steps.map((step) => Math.ceil(total / step) * step)])]
    .filter((amount) => amount >= total)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

export default function PosPage() {
  const cur = useCurrency();
  const language = useLanguage();
  const [items, setItems] = useState<Item[] | null>(null);
  const [topupCards, setTopupCards] = useState<PosTopupCard[]>([]);
  // Phone models the shop carries, to suggest when a cover is sold "for" a phone.
  const phoneModels = useMemo(() => {
    const set = new Set<string>();
    for (const it of items ?? []) {
      if (isPhoneCategory(`${it.category?.parentName ?? ""} ${it.category?.name ?? ""}`)) {
        const m = (it.model || it.name).trim();
        if (m) set.add(m);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [items]);
  // A scanned barcode no item has yet: pick the product it belongs to and it is saved on it.
  const [newBarcode, setNewBarcode] = useState<string | null>(null);
  const [barcodeSearch, setBarcodeSearch] = useState("");
  const [flashId, setFlashId] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  // Every IMEI on the shelf in this branch, by item, for the picker and for scanning.
  const [shelfImeis, setShelfImeis] = useState<Map<string, string[]>>(new Map());
  const [imeiInput, setImeiInput] = useState<Record<string, string>>({});
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [customers, setCustomers] = useState<Contact[]>([]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("ALL");
  // Up to four held sales at once (ခြင်းတောင်း ၁–၄): the cashier parks one customer
  // and rings up the next. Everything below reads the active cart's fields through
  // the same names as the old single cart; the setters write back into it.
  const [carts, setCarts] = useState<PosCart[]>(() => [emptyCart("1")]);
  const [activeCartId, setActiveCartId] = useState("1");
  const activeCart = carts.find((entry) => entry.id === activeCartId) ?? carts[0];
  const cart = activeCart.lines;
  const discount = activeCart.discount;
  const walletId = activeCart.walletId;
  // Part of the payment into a second wallet, e.g. half cash and half KBZPay.
  const splitOn = activeCart.splitOn;
  const wallet2Id = activeCart.wallet2Id;
  const splitAmount = activeCart.splitAmount;
  const customerId = activeCart.customerId;
  const payMode = activeCart.payMode;
  const partialAmount = activeCart.partialAmount;
  const cashReceived = activeCart.cashReceived;
  const onlineOrder = activeCart.onlineOrder;
  const applyTax = activeCart.applyTax;
  const outsideMode = activeCart.outsideMode;
  const outsideWalletId = activeCart.outsideWalletId;
  const outsideShop = activeCart.outsideShop;
  const cartSetter = <K extends keyof PosCart>(key: K): Dispatch<SetStateAction<PosCart[K]>> =>
    (value) => setCarts((current) => current.map((entry) => entry.id === activeCart.id
      ? { ...entry, [key]: typeof value === "function" ? (value as (prev: PosCart[K]) => PosCart[K])(entry[key]) : value }
      : entry));
  const setCart = cartSetter("lines");
  const setDiscount = cartSetter("discount");
  // The wallet setter is a dependency of the data load below, so it keeps one stable
  // identity (a fresh cartSetter every render would refetch on every render). It writes
  // to whichever cart is active when it is called, tracked through a ref.
  const activeCartIdRef = useRef(activeCart.id);
  useEffect(() => { activeCartIdRef.current = activeCart.id; }, [activeCart.id]);
  const setWalletId = useCallback<Dispatch<SetStateAction<string>>>((value) =>
    setCarts((current) => current.map((entry) => entry.id === activeCartIdRef.current
      ? { ...entry, walletId: typeof value === "function" ? (value as (prev: string) => string)(entry.walletId) : value }
      : entry)), []);
  const setSplitOn = cartSetter("splitOn");
  const setWallet2Id = cartSetter("wallet2Id");
  const setSplitAmount = cartSetter("splitAmount");
  const setCustomerId = cartSetter("customerId");
  const setPayMode = cartSetter("payMode");
  const setPartialAmount = cartSetter("partialAmount");
  const setCashReceived = cartSetter("cashReceived");
  const setOnlineOrder = cartSetter("onlineOrder");
  const setApplyTax = cartSetter("applyTax");
  const setOutsideMode = cartSetter("outsideMode");
  const setOutsideWalletId = cartSetter("outsideWalletId");
  const setOutsideShop = cartSetter("outsideShop");
  const [warrantySettings, setWarrantySettings] = useState<WarrantySettings>(DEFAULT_WARRANTY);
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(DEFAULT_TAX_SETTINGS);
  const [newCustomer, setNewCustomer] = useState<{ name: string; phone: string } | null>(null);
  // Goods fetched from another shop: the one being added, and how that shop is paid.
  const [outsideForm, setOutsideForm] = useState<{ name: string; quantity: string; price: string; cost: string; kind: OutsideKind } | null>(null);
  // A model tile tapped: its variants, to pick one from.
  const [picking, setPicking] = useState<ModelGroup<Item> | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastSale, setLastSale] = useState<SaleResult | null>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [cardFor, setCardFor] = useState<ReceiptData | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);
  const [restockFor, setRestockFor] = useState<Item | null>(null);
  const [restockQty, setRestockQty] = useState("1");
  const [restockImeis, setRestockImeis] = useState("");
  const [restockBusy, setRestockBusy] = useState(false);
  // A repair voucher scanned into the till, to hand the phone back.
  const [handBack, setHandBack] = useState<HandBackJob | null>(null);
  const [canScan, setCanScan] = useState(false);
  const { push } = useToast();
  const { defaultBranchId, me, hasPerm, phoneShop, featureEnabled } = useAuth();
  const netMode = useNetMode();
  // The id of the sale being completed; a new one once the cart changes (see checkout).
  const attemptRef = useRef<string | null>(null);
  // Phone warranties are a phone shop's: a mini mart offers none, whatever an item is called.
  const offered = phoneShop ? warrantySettings : { ...warrantySettings, newPhone: [], secondHand: [] };
  const draftKey = `mahar-pos:pos-draft:${me?.user.id ?? "anonymous"}`;

  const load = useCallback(() => {
    const urls = posDataUrls(defaultBranchId);
    api<{ items: Item[] }>(urls.items)
      .then((data) => setItems(data.items))
      .catch((error) => push(error.message, "error"));
    api<{ units: { imei: string; itemId: string }[] }>(urls.serials)
      .then((data) => {
        const byItem = new Map<string, string[]>();
        for (const u of data.units) byItem.set(u.itemId, [...(byItem.get(u.itemId) ?? []), u.imei]);
        setShelfImeis(byItem);
      })
      .catch(() => {});
    api<Wallet[]>(urls.wallets).then((data) => {
      setWallets(data);
      const cash = data.find((wallet) => wallet.currency === cur);
      if (cash) setWalletId((current) => current || cash.id);
    }).catch(() => {});
    api<{ contacts: Contact[] }>(urls.customers)
      .then((data) => setCustomers(data.contacts)).catch(() => {});
    api<{ settings: Record<string, unknown> }>(urls.warranty)
      .then((data) => setWarrantySettings(parseWarrantySettings(data.settings[WARRANTY_SETTING])))
      .catch(() => {});
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${TAX_SETTINGS_KEY}`)
      .then((data) => setTaxSettings(parseTaxSettings(data.settings[TAX_SETTINGS_KEY])))
      .catch(() => {});
  }, [push, defaultBranchId, cur, setWalletId]);

  useEffect(load, [load]);

  const billerOn = featureEnabled("biller") && hasPerm("biller.view");
  useEffect(() => {
    if (!billerOn) return;
    Promise.all([
      api<{ billers: { id: string; name: string; type: string; active: boolean; sellPercent: number }[] }>("/api/v1/billers"),
      api<{ amounts: number[]; onHand: Record<string, Record<string, number>> }>("/api/v1/billers/cards"),
    ]).then(([list, cards]) => setTopupCards(posTopupCards(list.billers, cards.amounts, cards.onHand))).catch(() => {});
  }, [billerOn]);

  // A changed sale is a different sale: it gets its own id when completed.
  useEffect(() => { attemptRef.current = null; }, [activeCartId, cart, discount, customerId, walletId, payMode, partialAmount, applyTax]);

  useEffect(() => {
    // Asked after mount: there is no window on the server to ask whether it can decode.
    const timer = window.setTimeout(() => setCanScan(scanningSupported()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!items || draftReady) return;
    const timer = window.setTimeout(() => {
      try {
        const raw = localStorage.getItem(draftKey);
        const draft = raw ? JSON.parse(raw) as Draft : null;
        if (draft && Date.now() - draft.savedAt < DRAFT_LIFETIME) {
          const byId = new Map(items.map((item) => [item.id, item]));
          const restoreLines = (lines: DraftLine[]): CartLine[] => lines.flatMap((line): CartLine[] => {
            if (line.topup) return [{ item: topupItemOf(line.topup), quantity: line.quantity, unitPrice: line.unitPrice, topup: line.topup }];
            if (line.outside) return [{ item: outsideItemOf(line.outside.name, line.outside.kind), quantity: line.quantity, unitPrice: line.unitPrice, warranty: line.warranty ?? null, note: line.note, outside: { cost: line.outside.cost, kind: line.outside.kind } }];
            const item = byId.get(line.itemId);
            if (!item) return [];
            const stock = item.trackStock === false ? Infinity : item.stockLevels
              .filter((level) => !defaultBranchId || level.branchId === defaultBranchId)
              .reduce((total, level) => total + level.quantity, 0);
            if (item.trackSerial) {
              const imeis = (line.imeis ?? []).slice(0, stock);
              return [{ item, quantity: imeis.length, unitPrice: line.unitPrice, warranty: line.warranty ?? null, note: line.note, imeis, foc: line.foc, listPrice: line.listPrice }];
            }
            return [{ item, quantity: Math.min(line.quantity, stock), unitPrice: line.unitPrice, warranty: line.warranty ?? null, note: line.note, foc: line.foc, listPrice: line.listPrice }];
          }).filter((line) => line.quantity > 0 || line.item.trackSerial || line.outside);
          // Old single-cart draft: it becomes cart ၁, nothing held is lost.
          const held: DraftCart[] = draft.carts?.length ? draft.carts.slice(0, MAX_CARTS) : [{
            ...emptyCart("1"),
            lines: draft.lines ?? [], discount: draft.discount ?? "0", walletId: draft.walletId ?? "",
            customerId: draft.customerId ?? "", payMode: draft.payMode ?? "full",
            partialAmount: draft.partialAmount ?? "", cashReceived: draft.cashReceived ?? "",
            onlineOrder: draft.onlineOrder ?? null, applyTax: draft.applyTax ?? true,
          }];
          const restored = held.map((entry) => ({ ...emptyCart(entry.id), ...entry, applyTax: entry.applyTax ?? true, lines: restoreLines(entry.lines ?? []) }));
          setCarts(restored);
          setActiveCartId(restored.some((entry) => entry.id === draft.activeCartId) ? draft.activeCartId! : restored[0].id);
        } else if (raw) {
          localStorage.removeItem(draftKey);
        }
      } catch {
        localStorage.removeItem(draftKey);
      }
      setDraftReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [defaultBranchId, draftKey, draftReady, items]);

  useEffect(() => {
    if (!draftReady) return;
    const draft: Draft = {
      savedAt: Date.now(),
      version: 2,
      activeCartId,
      carts: carts.map((entry) => ({
        ...entry,
        lines: entry.lines.map((line) => ({ itemId: line.item.id, quantity: line.quantity, unitPrice: line.unitPrice, warranty: line.warranty, note: line.note, imeis: line.imeis, foc: line.foc, listPrice: line.listPrice, outside: line.outside ? { name: line.item.name, cost: line.outside.cost, kind: line.outside.kind } : undefined, topup: line.topup })),
      })),
    };
    localStorage.setItem(draftKey, JSON.stringify(draft));
  }, [activeCartId, carts, draftKey, draftReady]);

  // Ready for a barcode scanner on a computer. On a phone the keyboard would pop up over
  // the products every time the page opens, so the cursor waits for a tap there.
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F2") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && cart.length > 0) {
        event.preventDefault();
        setReviewOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cart.length]);

  // Each main category, with its sub-categories right after it. Picking the main one shows all of them.
  const categories = useMemo(() => {
    if (!items) return [];
    return categoryChoices(items);
  }, [items]);

  const filtered = useMemo(() => {
    if (!items) return [];
    const needle = q.trim().toLowerCase();
    // Nothing on the shelf, nothing to sell: items out of stock in this branch are left off
    // the till. They still show under Items and Stock, where they can be restocked.
    const inStock = (item: Item) => item.trackStock === false || item.stockLevels
      .filter((level) => !defaultBranchId || level.branchId === defaultBranchId)
      .reduce((total, level) => total + level.quantity, 0) > 0;
    return items.filter((item) =>
      (inStock(item) || Boolean(needle)) &&
      inCategoryChoice(item, category) &&
      (!needle || itemMatchesQuery(needle, item))
    );
  }, [category, items, q, defaultBranchId]);

  /** The tapped tile pops and the cart bar bounces. */
  function showAdded(itemId: string) {
    setFlashId(itemId);
    setBump((n) => n + 1);
    window.setTimeout(() => setFlashId((id) => (id === itemId ? null : id)), 700);
  }

  function stockOf(item: Item) {
    if (item.trackStock === false) return Infinity;
    return item.stockLevels
      .filter((level) => !defaultBranchId || level.branchId === defaultBranchId)
      .reduce((total, level) => total + level.quantity, 0);
  }

  function inCart(id: string) {
    // Held carts hold real stock too: the cap is across all of them.
    return carts.reduce((total, entry) => total + entry.lines.reduce((sum, line) => line.item.id === id ? sum + line.quantity : sum, 0), 0);
  }

  function openRestock(item: Item) {
    if (hasPerm("item.manage") && hasPerm("stock.adjust") && defaultBranchId) {
      setRestockQty("1"); setRestockImeis(""); setRestockFor(item); return true;
    }
    return false;
  }

  function addToCart(item: Item, imei?: string) {
    if (item.trackSerial) {
      addTrackedUnit(item, imei);
      return;
    }
    if (inCart(item.id) >= stockOf(item)) {
      if (!openRestock(item)) push(`No more stock for ${item.name}`, "error");
      return;
    }
    setCart((current) => {
      const existing = current.find((line) => line.item.id === item.id);
      if (existing) {
        return current.map((line) => line.item.id === item.id ? { ...line, item, quantity: line.quantity + 1 } : line);
      }
      // The newest line goes on top, where the cashier is looking.
      return [{
        item,
        quantity: 1,
        unitPrice: Number(BigInt(item.sellingPrice)) / 100,
        // A new or second-hand phone starts on the shop's first warranty choice for it.
        warranty: warrantyOptionsFor(offered, phoneCondition(item))[0] ?? null,
      }, ...current];
    });
    // Both tapping a product and scanning a barcode arrive here, so one beep covers both.
    // The out-of-stock case above returns before this: it gets the error tone instead.
    playBeep();
    showAdded(item.id);
  }

  /** A tracked phone: its row is opened, and the IMEI added when one is given. */
  function addTrackedUnit(item: Item, imei?: string) {
    const code = imei?.replace(/[\s-]/g, "").toUpperCase();
    const line = cart.find((l) => l.item.id === item.id);
    const chosen = line?.imeis ?? [];
    if (code && carts.some((entry) => entry.lines.some((l) => l.imeis?.includes(code)))) {
      push(`IMEI ${code} is already in the cart`, "error");
      return;
    }
    if (code && chosen.length >= stockOf(item)) {
      if (!openRestock(item)) push(`No more stock for ${item.name}`, "error");
      return;
    }
    if (!code && line) return; // already on the list; its picker is open
    if (!code && stockOf(item) <= 0) {
      if (!openRestock(item)) push(`No more stock for ${item.name}`, "error");
      return;
    }
    // Merge inside the updater: adding several IMEIs in one go (restock) must not
    // overwrite each other through a stale cart closure.
    setCart((current) => {
      const existing = current.find((l) => l.item.id === item.id);
      const imeis = code ? [...new Set([...(existing?.imeis ?? []), code])] : (existing?.imeis ?? []);
      return existing
        ? current.map((l) => l.item.id === item.id ? { ...l, item, imeis, quantity: imeis.length } : l)
        : [{
          item, imeis, quantity: imeis.length,
          unitPrice: Number(BigInt(item.sellingPrice)) / 100,
          warranty: warrantyOptionsFor(offered, phoneCondition(item))[0] ?? null,
        }, ...current];
    });
    playBeep();
    showAdded(item.id);
  }

  function removeImei(itemId: string, imei: string) {
    setCart((current) => current.map((l) => {
      if (l.item.id !== itemId) return l;
      const imeis = (l.imeis ?? []).filter((x) => x !== imei);
      return { ...l, imeis, quantity: imeis.length };
    }));
  }

  function changeQuantity(itemId: string, quantity: number) {
    const line = cart.find((entry) => entry.item.id === itemId);
    if (!line) return;
    if (quantity <= 0) {
      setCart((current) => current.filter((entry) => entry.item.id !== itemId));
      return;
    }
    setCart((current) => current.map((entry) => {
      if (entry.item.id !== itemId) return entry;
      if (entry.topup) {
        const cap = entry.topup.onHand;
        return { ...entry, quantity: cap == null ? quantity : Math.min(quantity, cap) };
      }
      if (entry.outside) return { ...entry, quantity };
      return { ...entry, quantity: Math.min(quantity, stockOf(entry.item)) };
    }));
  }

  function addTopupCard(card: PosTopupCard) {
    if (card.onHand === 0) return;
    setCart((current) => {
      const line = current.find((entry) => entry.item.id === card.id);
      if (line) {
        if (card.onHand != null && line.quantity >= card.onHand) return current;
        return current.map((entry) => entry.item.id === card.id ? { ...entry, quantity: entry.quantity + 1 } : entry);
      }
      const topup = { billerId: card.billerId, billerName: card.billerName, amount: card.amount, sellPercent: card.sellPercent, onHand: card.onHand };
      return [{ item: topupItemOf(topup), quantity: 1, unitPrice: card.amount, topup }, ...current];
    });
    playBeep();
    showAdded(card.id);
  }

  /** Adds goods fetched from another shop: named, priced, at that shop's best price. */
  function addOutside() {
    if (!outsideForm) return;
    const name = outsideForm.name.trim();
    const quantity = Math.max(1, Math.round(readAmount(outsideForm.quantity)) || 1);
    if (!name) return;
    const item = outsideItemOf(name, outsideForm.kind);
    setCart((current) => [{
      item, quantity, unitPrice: readAmount(outsideForm.price),
      warranty: warrantyOptionsFor(offered, phoneCondition(item))[0] ?? null,
      outside: { cost: readAmount(outsideForm.cost), kind: outsideForm.kind },
    }, ...current]);
    setOutsideForm(null);
    playBeep();
  }

  /** Put the item with this code in the cart. Shared by the three ways a code arrives:
   *  typed, sent by a USB or Bluetooth scanner (they type and press Enter), or read by
   *  the camera. */
  function addByCode(code: string): boolean {
    const needle = code.trim().toLowerCase();
    if (!needle || !items) return false;
    const exact = findItemByCode(items, code);
    if (!exact) {
      const imei = code.replace(/[\s-]/g, "").toUpperCase();
      for (const [itemId, list] of shelfImeis) {
        if (!list.includes(imei)) continue;
        const item = items.find((it) => it.id === itemId);
        if (item) { addToCart(item, imei); return true; }
      }
      return false;
    }
    addToCart(exact);
    return true;
  }

  /** A code that is not an item may be a repair voucher: its QR or its number. Found, it
   *  opens the hand-back window; not found, the scan is reported as an unknown code. */
  async function openRepairByCode(code: string): Promise<boolean> {
    const text = code.trim();
    const looksRepair = /\/track\//.test(text) || /^[A-Za-z]{1,8}[\s-]?\d{1,8}$/.test(text);
    if (!looksRepair) return false;
    if (!hasPerm("repair.view")) {
      push("Repair QR ဖတ်ရန် ခွင့်ပြုချက် မရှိပါ။", "error");
      return true;
    }
    try {
      const job = await api<HandBackJob>(`/api/v1/repairs/lookup?code=${encodeURIComponent(text)}`);
      playBeep();
      // Opening the window hands a finished, priced job back at once (ယူပြီး);
      // see RepairHandBack. The balance lands in the till wallet.
      setHandBack(job);
      return true;
    } catch {
      push("Repair Voucher မတွေ့ပါ — QR ကို ပြန်ဖတ်ကြည့်ပါ။", "error");
      return true;
    }
  }

  function closeSaleComplete() {
    setLastSale(null);
    setReceipt(null);
  }

  /** A code that looks like a printed barcode (no spaces, 6 or more characters) and that
   *  someone allowed to edit items scanned: offer to put it on an existing product. */
  function offerBarcode(code: string): boolean {
    const text = code.trim();
    if (!hasPerm("item.manage") || !/^[A-Za-z0-9-]{6,40}$/.test(text)) return false;
    setBarcodeSearch("");
    setNewBarcode(text);
    return true;
  }

  async function saveBarcode(item: Item) {
    if (!newBarcode) return;
    try {
      await api(`/api/v1/items/${item.id}`, { method: "PATCH", body: { addBarcode: newBarcode } });
      const owned = [item.barcode, ...(item.extraBarcodes ?? [])].some((c) => c?.toLowerCase() === newBarcode.toLowerCase());
      const updated = !item.barcode
        ? { ...item, barcode: newBarcode }
        : owned
          ? item
          : { ...item, extraBarcodes: [...(item.extraBarcodes ?? []), newBarcode] };
      setItems((current) => current?.map((it) => (it.id === item.id ? updated : it)) ?? current);
      setNewBarcode(null);
      setQ("");
      addToCart(updated);
      push(`Barcode saved on ${item.name}`, "success");
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not save the barcode", "error");
    }
  }

  function scan(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    if (addByCode(q)) {
      event.preventDefault();
      setQ("");
      return;
    }
    const code = q;
    void openRepairByCode(code).then((found) => {
      if (found) setQ("");
      else if (offerBarcode(code)) setQ("");
    });
  }

  const cardTotal = cart.reduce((sum, line) => sum + (line.topup ? line.quantity * line.unitPrice : 0), 0);
  const goodsSubtotal = cart.reduce((sum, line) => sum + (line.topup ? 0 : line.quantity * line.unitPrice), 0);
  // A card's face value is not discounted: the biller sale has to match the cards.
  const subtotal = goodsSubtotal + cardTotal;
  const disc = readAmount(discount);
  const goodsTotal = Math.max(0, goodsSubtotal - disc);
  const taxApplied = taxSettings.enabled && applyTax;
  const { taxAmount, total } = taxTotals(goodsTotal + cardTotal, taxSettings, applyTax);
  // What the customer still owes beyond the cards (paid in cash with the sale):
  // the goods, the discount taken off, and the tax when it is added on top.
  const goodsDue = total - cardTotal;
  const goodsPaid = payMode === "full" ? goodsDue : payMode === "credit" ? 0 : Math.min(goodsDue, readAmount(partialAmount));
  // Cards are paid in cash with the sale. Credit applies only to the other goods.
  const paidAmount = goodsPaid + cardTotal;
  const creditAmount = total - paidAmount;
  const received = readAmount(cashReceived);
  const change = payMode === "full" ? Math.max(0, received - total) : 0;
  const split = splitOn && paidAmount > 0;
  const part2 = split ? Math.min(readAmount(splitAmount), paidAmount) : 0;
  const part1 = paidAmount - part2;
  const splitOk = !split || (part2 > 0 && part1 > 0 && Boolean(wallet2Id) && wallet2Id !== walletId);
  const missingImei = cart.find((l) => l.item.trackSerial && l.quantity < 1);
  // A partial amount over the total used to be capped silently, so the till took less
  // than the cashier typed with no sign of it. Say so, and do not check out until fixed.
  const partialOver = payMode === "partial" && readAmount(partialAmount) > goodsDue;
  // A line priced at 0 that was not marked FOC goes out free; warn before checkout.
  const zeroPriced = cart.filter((l) => !l.topup && !l.foc && l.unitPrice === 0);
  const outsideCost = cart.reduce((total, line) => total + (line.outside ? line.outside.cost * line.quantity : 0), 0);
  const outsideOk = outsideCost <= 0 || (outsideMode === "PAID" ? Boolean(outsideWalletId) : outsideShop.trim().length > 0);
  const canCheckout = cart.length > 0 && !missingImei && !partialOver && outsideOk && disc >= 0 && disc <= goodsSubtotal &&
    (paidAmount === 0 || Boolean(walletId)) && splitOk &&
    (creditAmount === 0 || Boolean(customerId)) &&
    (payMode !== "full" || !cashReceived || received >= total);

  function clearSale() {
    setCart([]);
    setDiscount("0");
    setPartialAmount("");
    setCashReceived("");
    setPayMode("full");
    setCustomerId("");
    setSplitOn(false);
    setWallet2Id("");
    setSplitAmount("");
    setOnlineOrder(null);
    setApplyTax(true);
    setOutsideShop("");
  }

  const cartCount = (entry: PosCart) => entry.lines.reduce((sum, line) => sum + line.quantity, 0);
  const cartTotal = (entry: PosCart) => {
    const goods = entry.lines.reduce((sum, line) => sum + (line.topup ? 0 : line.quantity * line.unitPrice), 0);
    const cards = entry.lines.reduce((sum, line) => sum + (line.topup ? line.quantity * line.unitPrice : 0), 0);
    return taxTotals(Math.max(0, goods - readAmount(entry.discount)) + cards, taxSettings, entry.applyTax).total;
  };

  function addCart() {
    if (carts.length >= MAX_CARTS) return;
    const used = new Set(carts.map((entry) => entry.id));
    const id = ["1", "2", "3", "4"].find((n) => !used.has(n))!;
    // The new sale starts on the same wallet the cashier is already using.
    setCarts((current) => [...current, emptyCart(id, walletId)].sort((a, b) => a.id.localeCompare(b.id)));
    setActiveCartId(id);
  }

  function closeCart(entry: PosCart) {
    if (entry.lines.length > 0 && !window.confirm(`ခြင်းတောင်း ${entry.id} ထဲက ပစ္စည်းများ ပယ်ဖျက်မလား?`)) return;
    if (carts.length === 1) {
      setCarts([emptyCart(entry.id, walletId)]);
      return;
    }
    const rest = carts.filter((other) => other.id !== entry.id);
    setCarts(rest);
    if (entry.id === activeCartId) setActiveCartId(rest[0].id);
  }

  /** Adds a customer from the till without leaving the sale, and picks them. */
  async function addCustomer() {
    if (!newCustomer?.name.trim()) return;
    setBusy(true);
    try {
      const c = await api<Contact>("/api/v1/customers", {
        method: "POST",
        body: { name: newCustomer.name.trim(), phone: newCustomer.phone.trim() || undefined, type: "CUSTOMER" },
      });
      setCustomers((list) => [...list, c].sort((a, b) => a.name.localeCompare(b.name)));
      setCustomerId(c.id);
      setNewCustomer(null);
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function checkout() {
    if (!canCheckout) return;
    setBusy(true);
    try {
      const goods = cart.filter((line) => !line.topup);
      const cards = cart.filter((line) => line.topup);
      const body: Record<string, unknown> = {
          branchId: defaultBranchId,
          customerId: customerId || undefined,
          lines: cart.map((line) => line.topup ? {
            itemId: "",
            quantity: line.quantity,
            unitPrice: line.unitPrice.toString(),
            topup: { billerId: line.topup.billerId, amount: line.topup.amount },
          } : line.outside ? {
            itemId: "",
            outside: { name: line.item.name, cost: line.outside.cost.toString() },
            quantity: line.quantity,
            unitPrice: line.unitPrice.toString(),
            warranty: line.warranty?.label,
            warrantyDays: line.warranty?.days,
            warrantyCondition: line.warranty ? phoneCondition(line.item) ?? undefined : undefined,
            note: line.note?.trim() || undefined,
          } : ({
            itemId: line.item.id,
            quantity: line.quantity,
            unitPrice: line.unitPrice.toString(),
            warranty: line.warranty?.label,
            warrantyDays: line.warranty?.days,
            warrantyCondition: line.warranty ? phoneCondition(line.item) ?? undefined : undefined,
            note: [line.foc ? "FOC (gift)" : "", line.note?.trim() ?? ""].filter(Boolean).join(" · ") || undefined,
            imeis: line.item.trackSerial ? line.imeis : undefined,
          })),
          discount: disc.toString(),
          applyTax: taxApplied,
          paidAmount: paidAmount.toString(),
          walletId: paidAmount > 0 ? walletId : undefined,
          payments: split
            ? [{ walletId, amount: part1.toString() }, { walletId: wallet2Id, amount: part2.toString() }]
            : undefined,
          outsidePay: outsideCost > 0
            ? outsideMode === "PAID" ? { walletId: outsideWalletId, supplierName: outsideShop.trim() || undefined } : { supplierName: outsideShop.trim() }
            : undefined,
          notes: onlineOrder ? `Online order ${onlineOrder.orderNo} · ${onlineOrder.customerName} ${onlineOrder.customerPhone}` : undefined,
      };
      // Captured before clearSale empties the cart, or there would be nothing to print.
      const slip = (txnNo: string, at: Date): ReceiptData => ({
        txnNo,
        at: at.toISOString(),
        shopName: me?.business?.name ?? "Mahar Mini POS",
        shopLogo: me?.business?.logoUrl ?? undefined,
        shopPhone: me?.business?.phone ?? undefined,
        shopAddress: me?.business?.address ?? undefined,
        currency: me?.business?.currency,
        customerName: customers.find((c) => c.id === customerId)?.name,
        customerAddress: customers.find((c) => c.id === customerId)?.address ?? undefined,
        cashierName: me?.user.name,
        lines: cart.map((line) => ({
          name: line.item.name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          warranty: line.warranty?.label,
          warrantyUntil: line.warranty ? warrantyUntil(at, line.warranty.days)?.toISOString() : undefined,
          warrantyCondition: line.warranty ? phoneCondition(line.item) ?? undefined : undefined,
          note: line.note?.trim() || undefined,
          imeis: line.imeis?.length ? line.imeis : undefined,
          foc: line.foc || undefined,
        })),
        subtotal,
        discount: disc,
        taxAmount: taxApplied ? taxAmount : undefined,
        taxRate: taxApplied ? taxSettings.rate : undefined,
        taxName: taxApplied ? taxSettings.name : undefined,
        taxMode: taxApplied ? taxSettings.mode : undefined,
        total,
        paid: paidAmount,
        change,
        credit: creditAmount,
      });

      // One id for this sale, kept while the cart is unchanged: pressing Complete again after a
      // reply lost on a weak connection, or keeping it on the device after one, can never
      // record it twice.
      const clientRef = (attemptRef.current ??= crypto.randomUUID());
      const at = new Date();
      body.clientRef = clientRef;
      body.date = businessDateOf(at);

      /** Keeps the sale on this device, to be sent later (offline or sync mode). */
      const keepOnDevice = (): SaleResult & { slip: ReceiptData } => {
        if (onlineOrder) throw new Error("An online order needs the internet to be completed");
        if (!me) throw new Error("Sale failed");
        const txnNo = `OFFLINE-${clientRef.slice(0, 6).toUpperCase()}`;
        const kept = slip(txnNo, at);
        try {
          enqueueSale(me.user.id, {
            clientRef, at: at.toISOString(),
            body: { ...body, offline: { at: at.toISOString() } },
            receipt: kept, total: Math.round(total * 100), status: "pending",
          });
        } catch {
          throw new Error("This device has no room left to keep the sale. Free some space or connect to the internet.");
        }
        // Until it is sent, the till still counts what left the shelf: stock goes down here,
        // and a phone sold by IMEI is not offered again.
        const sold = new Map<string, number>();
        for (const line of goods) if (!line.outside && !line.topup) sold.set(line.item.id, (sold.get(line.item.id) ?? 0) + line.quantity);
        setItems((list) => list?.map((it) => sold.has(it.id)
          ? { ...it, stockLevels: it.stockLevels.map((s) => s.branchId === defaultBranchId ? { ...s, quantity: s.quantity - sold.get(it.id)! } : s) }
          : it) ?? list);
        const soldImeis = new Set(cart.flatMap((line) => line.imeis ?? []));
        if (soldImeis.size) setShelfImeis((map) => new Map([...map].map(([id, list]) => [id, list.filter((i) => !soldImeis.has(i))])));
        // In minor units (pya), as the server answers.
        return { id: "", txnNo, total: Math.round(total * 100).toString(), profit: "0", offline: true, slip: kept };
      };

      let sale: SaleResult & { slip: ReceiptData };
      if (netMode === "offline") {
        sale = keepOnDevice();
      } else {
        try {
          // A sale waits at most this long on a weak connection before the till decides.
          // Top-up cards are lines of this same sale: one wallet receipt, and Sale History
          // lists them with the other goods. The server records the float beside it.
          const sent = await api<SaleResult>("/api/v1/sales", { method: "POST", body, timeoutMs: 15_000 });
          sale = { ...sent, slip: slip(sent.txnNo, new Date()) };
        } catch (error) {
          if (!isNetworkError(error)) throw error;
          if (netMode !== "sync") throw new Error("No internet, or the connection is too slow: the sale is not confirmed. Press Complete sale again when connected; it will not be recorded twice.");
          sale = keepOnDevice();
        }
      }
      if (!sale.offline && cards.length) {
        setTopupCards((list) => list.map((card) => {
          const sold = cards.find((line) => line.item.id === card.id);
          if (!sold || card.onHand == null) return card;
          return { ...card, onHand: Math.max(0, card.onHand - sold.quantity) };
        }));
      }
      attemptRef.current = null;
      // The online order this sale rang up is done; the sale stands even if this fails.
      if (onlineOrder && !sale.offline) {
        api(`/api/v1/online-shop/orders/${onlineOrder.id}`, { method: "PATCH", body: { status: "COMPLETED", saleId: sale.id } })
          .catch((e) => push(e instanceof Error ? e.message : "Could not close the online order", "error"));
      }
      setReceipt(sale.slip);
      setReviewOpen(false);
      setLastSale(sale);
      if (!sale.offline && warrantyLines(sale.slip).some((line) => line.warrantyCondition === "SECOND")) {
        setCardFor(sale.slip);
      }
      // A finished sale opens a modal rather than a toast, so it would otherwise be the
      // one completion in the app that made no sound.
      playSuccess();
      clearSale();
      if (!sale.offline) load();
    } catch (error) {
      push(error instanceof Error ? error.message : "Sale failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!items) return <Spinner />;

  return (
    <div className={cn("mx-auto max-w-7xl", cart.length > 0 && "pb-20 lg:pb-0")}>
      <PageHeader title={<>Sales &amp; POS</>} />
      <NetModeBar />
      {/* Held sales: cart tabs live in the header so the page keeps its space. */}
      <PageActions compact>
        <div className="flex items-center gap-1" role="tablist" aria-label="ခြင်းတောင်းများ">
          {carts.map((entry) => {
            const active = entry.id === activeCart.id;
            const count = cartCount(entry);
            return (
              <div key={entry.id} className={cn("flex min-h-9 shrink-0 items-center rounded-lg border text-[13px] sm:text-sm", active ? "border-brand-600 bg-brand-50 font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "border-gray-200 bg-white text-gray-600 dark:border-night-700 dark:bg-night-850 dark:text-zinc-300")}>
                <button type="button" role="tab" aria-selected={active} aria-label={`ခြင်းတောင်း ${entry.id}`} title={`ခြင်းတောင်း ${entry.id}`} onClick={() => setActiveCartId(entry.id)} className="flex min-h-9 items-center gap-1 py-1 pl-2 pr-0.5 sm:pl-2.5">
                  <ShoppingCart size={14} className="shrink-0" />
                  <span className="tabular-nums">{entry.id}</span>
                  {count > 0 && <span className="rounded-full bg-brand-600 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">{count}<span className="hidden sm:inline"> · {fmtMoney(Math.round(cartTotal(entry) * 100).toString(), cur)}</span></span>}
                </button>
                {active && (carts.length > 1 || entry.lines.length > 0) && (
                  <button type="button" aria-label={`ခြင်းတောင်း ${entry.id} ပိတ်မည်`} title="ပိတ်မည်" onClick={() => closeCart(entry)} className="flex min-h-9 min-w-9 items-center justify-center rounded-r-lg text-gray-400 hover:text-red-600 dark:hover:text-red-400">
                    <X size={14} />
                  </button>
                )}
              </div>
            );
          })}
          {carts.length < MAX_CARTS && (
            <button type="button" onClick={addCart} aria-label="ခြင်းတောင်း အသစ်" title="ခြင်းတောင်း အသစ်" className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-dashed border-gray-300 px-2 py-1 text-[13px] font-medium text-brand-600 dark:text-brand-300 dark:border-night-700 sm:px-2.5 sm:text-sm">
              <Plus size={15} /><span className="hidden md:inline">ခြင်းတောင်း အသစ်</span>
            </button>
          )}
        </div>
      </PageActions>
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-5 lg:gap-3">
        {/* On a wide screen the items stay in view beside the cart, as tall as it, and the
            grid scrolls inside: down to the bottom of the screen, never stopping short. */}
        <div className="min-w-0 space-y-2 lg:sticky lg:top-3 lg:col-span-3 lg:self-start">
          <div className="grid shrink-0 gap-2 sm:grid-cols-[1fr_12rem]">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchRef}
                value={q}
                onChange={(event) => setQ(event.target.value)}
                onKeyDown={scan}
                placeholder="Search or scan barcode..."
                className="h-10 w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500 dark:border-night-700 dark:bg-night-800"
              />
              {canScan && (
                <button
                  type="button"
                  onClick={() => setScanning(true)}
                  aria-label="Scan with the camera"
                  title="Scan with the camera"
                  className="absolute right-0.5 top-0.5 flex h-9 w-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-night-750"
                >
                  <Camera size={17} />
                </button>
              )}
            </div>
            <Select className="h-10! min-h-10! py-1.5! sm:min-h-10!" value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="ALL">All categories</option>
              {categories.map((name) => <option key={name} value={name}>{name}</option>)}
              {topupCards.length > 0 && <option value={POS_TOPUP_CATEGORY}>{POS_TOPUP_CATEGORY}</option>}
            </Select>
          </div>
          <div className="grid max-h-[42dvh] grid-cols-2 content-start gap-2 overflow-y-auto sm:max-h-[55dvh] sm:grid-cols-3 lg:max-h-[calc(100dvh-8.5rem)] lg:grid-cols-2 xl:grid-cols-3">
            {(category === "ALL" || category === POS_TOPUP_CATEGORY) && topupCards.filter((card) => {
              const needle = q.trim().toLowerCase();
              if (!needle) return true;
              return `${card.billerName} ${card.amount}`.toLowerCase().includes(needle);
            }).map((card) => {
              const line = cart.find((entry) => entry.item.id === card.id);
              const left = card.onHand == null ? null : card.onHand - (line?.quantity ?? 0);
              const name = `${card.billerName} ${card.amount.toLocaleString("en-US")}`;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => addTopupCard(card)}
                  disabled={left === 0}
                  title={name}
                  className={cn(
                    "relative flex min-h-[5.5rem] flex-col justify-between gap-1.5 rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-left shadow-sm transition hover:border-amber-400 dark:border-amber-500/30 dark:bg-amber-500/10",
                    left === 0 && "opacity-40"
                  )}
                >
                  <div className="min-w-0">
                    <div className="line-clamp-2 text-xs font-medium leading-[1.45]">{name}</div>
                    <div className="text-[11px] text-amber-800 dark:text-amber-300">{POS_TOPUP_CATEGORY}</div>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold tabular-nums text-brand-600 dark:text-brand-300">{card.amount.toLocaleString("en-US")}</span>
                    <span className="shrink-0 text-[11px] text-gray-500 dark:text-zinc-400">{left == null ? "Card" : stockLabel(left)}</span>
                  </div>
                </button>
              );
            })}
            {category !== POS_TOPUP_CATEGORY && groupByModel(filtered).map((g) => {
              // A model with variants is one tile; the variant is picked from it.
              if (g.items.length > 1) {
                const left = g.items.reduce((n, it) => n + Math.max(0, stockOf(it) - inCart(it.id)), 0);
                const { low, high } = priceSpan(g.items.map((it) => BigInt(it.sellingPrice)));
                return (
                  <button
                    key={g.key}
                    onClick={() => setPicking(g)}
                    disabled={left <= 0}
                    title={g.items.map((it) => it.name).join("\n")}
                    className={cn(
                      "relative flex min-h-[5.5rem] flex-col justify-between gap-1.5 rounded-xl border border-brand-200 bg-brand-50/40 p-2.5 text-left shadow-sm transition hover:border-brand-400 dark:border-brand-500/30 dark:bg-brand-500/10",
                      left <= 0 && "opacity-40"
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <ProductKindIcon item={g.items[0]} size={15} className="mt-0.5 h-7 w-7 rounded-md" />
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-xs font-medium leading-[1.45] [overflow-wrap:anywhere]">{g.model}</div>
                        <div className="text-[11px] text-brand-700 dark:text-brand-300">{`${g.items.length} variants`}</div>
                      </div>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-bold tabular-nums text-brand-600 dark:text-brand-300">{low === high ? fmtMoney(low.toString(), cur) : `${fmtMoney(low.toString(), cur)}+`}</span>
                      <span className={cn("shrink-0 text-[11px]", left <= 2 ? "font-medium text-amber-600 dark:text-amber-400" : "text-gray-500 dark:text-zinc-400")}>
                        {stockLabel(left)}
                      </span>
                    </div>
                  </button>
                );
              }
              const item = g.items[0];
              const available = stockOf(item) - inCart(item.id);
              const flashing = flashId === item.id;
              return (
                <button
                  key={flashing ? `${item.id}-flash` : item.id}
                  onClick={() => addToCart(item)}
                  disabled={available <= 0 && !(hasPerm("item.manage") && hasPerm("stock.adjust"))}
                  // Full name on hover / long-press; the tile itself shows two lines so a row
                  // of parts with long compatibility lists stays the height of a short one.
                  title={`${item.name}\n${item.sku}`}
                  className={cn(
                    "relative flex min-h-[5.5rem] flex-col justify-between gap-1.5 rounded-xl border border-gray-200 bg-white p-2.5 text-left shadow-sm transition hover:border-brand-400 dark:border-night-750 dark:bg-night-850",
                    available <= 0 && "opacity-40",
                    flashing && "animate-tile-pop border-green-500 ring-2 ring-green-400/60"
                  )}
                >
                  {flashing && (
                    <span className="animate-fade-check pointer-events-none absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-green-500 text-[11px] font-bold text-white">✓</span>
                  )}

                  <div className="flex items-start gap-2">
                    <ProductKindIcon item={item} size={15} className="mt-0.5 h-7 w-7 rounded-md" />
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-xs font-medium leading-[1.45] [overflow-wrap:anywhere]">{item.name}</div>
                      {conditionText(item) && <div className="truncate text-[10px] text-gray-500 dark:text-zinc-400">{conditionText(item)}</div>}
                    </div>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(item.sellingPrice, cur)}</span>
                    <span className={cn("shrink-0 text-[11px]", available <= 2 ? "font-medium text-amber-600 dark:text-amber-400" : "text-gray-500 dark:text-zinc-400")}>
                      {stockLabel(available)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0 space-y-2 lg:col-span-2">
        <div id="pos-cart" className="scroll-mt-4" />
        {/* Desktop: the cart is a panel the height of the screen. Lines and payment scroll
            inside it, and the total with the Review button stays pinned at its foot, so the
            cashier never scrolls the page to see what the sale comes to. Its height leaves
            room for the top bar above it, or the button would start below the screen. */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-night-750 dark:bg-night-850 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-4.5rem)]">
          <div className="flex shrink-0 items-center justify-between border-b border-gray-100 px-3 py-1.5 dark:border-night-750">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <ShoppingCart size={16} className="text-brand-600 dark:text-brand-300" />Cart
              {cart.length > 0 && <span className="whitespace-nowrap rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{cart.reduce((sum, line) => sum + line.quantity, 0)}</span>}
            </h3>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => setOutsideForm({ name: "", quantity: "1", price: "", cost: "", kind: "" })} className="inline-flex min-h-9 items-center whitespace-nowrap rounded-md px-1.5 text-xs font-medium text-brand-600 dark:text-brand-300" title="Sell something fetched from another shop">
                + Outside item
              </button>
              {cart.length > 0 && (
                <button type="button" onClick={clearSale} className="inline-flex min-h-9 items-center whitespace-nowrap rounded-md px-1.5 text-xs font-medium text-red-600 dark:text-red-400">Clear</button>
              )}
            </div>
          </div>
          {onlineOrder && (
            <div className="flex shrink-0 items-center gap-2 border-b border-purple-100 bg-purple-50 px-3 py-1.5 text-xs text-purple-800 dark:border-purple-500/30 dark:bg-purple-500/10 dark:text-purple-300">
              <span className="min-w-0 flex-1 truncate">Online order <b>{onlineOrder.orderNo}</b> · {onlineOrder.customerName} {onlineOrder.customerPhone}</span>
              <button type="button" className="shrink-0 font-medium hover:underline" onClick={() => setOnlineOrder(null)}>Unlink</button>
            </div>
          )}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5 sm:p-3">
          {cart.length === 0 ? (
            <p className="py-3 text-center text-xs text-gray-400">Add items from the list</p>
          ) : (
            <div className="max-h-80 divide-y divide-gray-100 overflow-y-auto dark:divide-night-750 lg:max-h-none lg:overflow-visible">
              {/* Phone-model suggestions for the "which phone" box on a cover line. */}
              <datalist id="pos-phone-models">{phoneModels.map((m) => <option key={m} value={m} />)}</datalist>
              {cart.map((line) => (
                <div key={line.item.id} className="space-y-1.5 py-1.5 text-sm first:pt-0">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium leading-tight" title={line.item.name}>{line.item.name}</div>
                      {conditionText(line.item) && <div className="truncate text-[11px] text-gray-500 dark:text-zinc-400">{conditionText(line.item)}</div>}
                      <div className="text-[11px] tabular-nums text-gray-500 dark:text-zinc-400">{line.foc ? "FOC" : `${line.unitPrice.toLocaleString()} × ${line.quantity}`}</div>
                      {line.outside && <div className="text-[11px] text-amber-700 dark:text-amber-300"><span>Other shop</span> · <span>best price</span> {line.outside.cost.toLocaleString()}</div>}
                    </div>
                    {line.item.trackSerial ? (
                      <span className="flex h-9 shrink-0 items-center whitespace-nowrap rounded-md bg-brand-50 px-2 text-xs font-semibold tabular-nums text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                        {line.quantity} pc{line.quantity === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <div className="flex h-9 shrink-0 items-center overflow-hidden rounded-md border border-gray-300 dark:border-night-700">
                        <button type="button" onClick={() => changeQuantity(line.item.id, line.quantity - 1)} className="flex h-full w-9 items-center justify-center hover:bg-gray-50 dark:hover:bg-night-800" aria-label="Decrease quantity"><Minus size={14} /></button>
                        <span className="w-7 text-center text-sm font-semibold tabular-nums">{line.quantity}</span>
                        <button type="button" onClick={() => changeQuantity(line.item.id, line.quantity + 1)} disabled={line.topup ? line.topup.onHand != null && line.quantity >= line.topup.onHand : !line.outside && line.quantity >= stockOf(line.item)} className="flex h-full w-9 items-center justify-center hover:bg-gray-50 disabled:opacity-30 dark:hover:bg-night-800" aria-label="Increase quantity"><Plus size={14} /></button>
                      </div>
                    )}
                    <b className="w-20 shrink-0 text-right tabular-nums sm:w-24">{(line.unitPrice * line.quantity).toLocaleString()}</b>
                    <button onClick={() => changeQuantity(line.item.id, 0)} className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10 dark:hover:text-red-400" aria-label={`Remove ${line.item.name}`}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {!line.topup && <div className="flex items-center gap-2 text-xs">
                    {line.foc ? (
                      <span className="flex min-h-9 items-center whitespace-nowrap font-medium text-pink-700 dark:text-pink-300">Free gift · 0 MMK</span>
                    ) : (
                      <label className="flex items-center gap-1.5 text-gray-500 dark:text-zinc-400">
                        Price
                        <input
                          aria-label={`Selling price for ${line.item.name}`}
                          value={line.unitPrice.toLocaleString("en-US")}
                          onChange={(event) => {
                            const value = Math.max(0, readAmount(event.target.value));
                            setCart((current) => current.map((entry) => entry.item.id === line.item.id ? { ...entry, unitPrice: value } : entry));
                          }}
                          inputMode="decimal"
                          className="h-9 w-24 rounded-md border border-gray-300 bg-white px-2 text-right text-xs tabular-nums text-gray-900 outline-none focus:border-brand-500 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100"
                        />
                      </label>
                    )}
                    {/* Gifts are accessories (charger, case, glass); a line already marked keeps the box to undo it. */}
                    {(line.foc || isAccessory(line.item)) && <label className={cn("ml-auto flex min-h-9 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-1 text-[11px] font-medium", line.foc ? "text-pink-700 dark:text-pink-300" : "text-gray-400")} title="Free gift with the sale">
                      <input
                        type="checkbox"
                        className="h-3 w-3"
                        checked={Boolean(line.foc)}
                        onChange={(e) => setCart((current) => current.map((entry) => entry.item.id !== line.item.id ? entry
                          : e.target.checked
                            ? { ...entry, foc: true, listPrice: entry.unitPrice, unitPrice: 0 }
                            : { ...entry, foc: false, unitPrice: entry.listPrice ?? Number(BigInt(entry.item.sellingPrice)) / 100 }))}
                      />
                      FOC
                    </label>}
                  </div>}
                  {!line.topup && (() => {
                    const condition = phoneCondition(line.item);
                    const options = warrantyOptionsFor(offered, condition);
                    if (options.length === 0) return null;
                    return (
                      <div className="space-y-1 rounded-md bg-brand-50 px-2 py-1.5 text-xs dark:bg-brand-500/10">
                        <label className="flex items-center gap-2">
                          <ShieldCheck size={15} className="shrink-0 text-brand-600 dark:text-brand-300" />
                          <span className="shrink-0 whitespace-nowrap font-medium text-brand-700 dark:text-brand-300">
                            {condition === "NEW" ? "New phone" : "Second-hand"}
                          </span>
                          <select
                            aria-label={`Warranty for ${line.item.name}`}
                            value={line.warranty?.label ?? ""}
                            onChange={(e) => {
                              const picked = options.find((o) => o.label === e.target.value) ?? null;
                              setCart((current) => current.map((entry) => entry.item.id === line.item.id ? { ...entry, warranty: picked } : entry));
                            }}
                            className="h-9 min-w-0 flex-1 rounded-md border border-brand-200 bg-white px-2 text-xs outline-none focus:border-brand-500 dark:border-brand-500/30 dark:bg-night-800"
                          >
                            {options.map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
                          </select>
                        </label>
                        {/* Printed on the receipt and the warranty card. */}
                        <input
                          aria-label={`Note for ${line.item.name}`}
                          value={line.note ?? ""}
                          maxLength={200}
                          placeholder="Note: IMEI, traded in with iPhone 8…"
                          onChange={(e) => setCart((current) => current.map((entry) => entry.item.id === line.item.id ? { ...entry, note: e.target.value } : entry))}
                          className="h-9 w-full rounded-md border border-brand-200 bg-white px-2 text-xs outline-none focus:border-brand-500 dark:border-brand-500/30 dark:bg-night-800"
                        />
                      </div>
                    );
                  })()}
                  {/* A cover is for a particular phone; the till asks which (optional), both for
                      the receipt and a later "which model's covers sell best" report. */}
                  {isCover(line.item) && (
                    <input
                      list="pos-phone-models"
                      aria-label={`Which phone the ${line.item.name} is for`}
                      value={line.note ?? ""}
                      maxLength={200}
                      placeholder="For which phone? (optional) — iPhone 15"
                      onChange={(e) => setCart((current) => current.map((entry) => entry.item.id === line.item.id ? { ...entry, note: e.target.value } : entry))}
                      className="h-9 w-full rounded-md border border-brand-200 bg-white px-2 text-xs outline-none focus:border-brand-500 dark:border-brand-500/30 dark:bg-night-800"
                    />
                  )}
                  {line.item.trackSerial && (() => {
                    // The phones on the shelf for this model that are not already in the cart.
                    const taken = new Set(cart.flatMap((l) => l.imeis ?? []));
                    const free = (shelfImeis.get(line.item.id) ?? []).filter((i) => !taken.has(i));
                    const typed = imeiInput[line.item.id] ?? "";
                    const add = (value: string) => {
                      if (!value.trim()) return;
                      addTrackedUnit(line.item, value);
                      setImeiInput((m) => ({ ...m, [line.item.id]: "" }));
                    };
                    return (
                      <div className="space-y-1 rounded-md border border-brand-200 bg-brand-50/60 p-1.5 dark:border-brand-500/30 dark:bg-brand-500/10">
                        <div className="flex flex-wrap gap-1.5">
                          {(line.imeis ?? []).map((imei) => (
                            <span key={imei} className="flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md bg-white py-1 pl-2 pr-1 font-mono text-xs tabular-nums shadow-sm dark:bg-night-800">
                              {imei}
                              <button type="button" aria-label={`Remove ${imei}`} onClick={() => removeImei(line.item.id, imei)} className="flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:text-red-600 dark:hover:text-red-400">×</button>
                            </span>
                          ))}
                          {(line.imeis ?? []).length === 0 && <span className="text-xs font-medium text-red-600 dark:text-red-400">Pick the IMEI of the phone being sold</span>}
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            list={`imeis-${line.item.id}`}
                            value={typed}
                            onChange={(e) => {
                              const v = e.target.value;
                              // Choosing from the list fills the whole number: add it straight away.
                              if (free.includes(v.trim().toUpperCase())) add(v);
                              else setImeiInput((m) => ({ ...m, [line.item.id]: v }));
                            }}
                            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(typed); } }}
                            placeholder={free.length ? `Pick or scan IMEI (${free.length} in stock)` : "Scan or type IMEI"}
                            className="min-h-9 min-w-0 flex-1 rounded-md border border-brand-200 bg-white px-2 font-mono text-xs dark:border-brand-500/30 dark:bg-night-800"
                          />
                          <datalist id={`imeis-${line.item.id}`}>
                            {free.map((i) => <option key={i} value={i} />)}
                          </datalist>
                          <Button size="sm" variant="secondary" disabled={!typed.trim()} onClick={() => add(typed)}>Add</Button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>
          )}

          {outsideCost > 0 && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
              <div className="flex justify-between text-xs">
                <span className="font-medium">{"Other shop's money"}</span>
                <b className="tabular-nums">{outsideCost.toLocaleString()} MMK</b>
              </div>
              <div className="flex gap-1 rounded-lg bg-white/70 p-1 text-xs dark:bg-night-800">
                {(["PAID", "OWE"] as const).map((mode) => (
                  <button key={mode} type="button" onClick={() => { setOutsideMode(mode); if (mode === "PAID" && !outsideWalletId) setOutsideWalletId(walletId); }} className={cn("flex min-h-9 flex-1 items-center justify-center whitespace-nowrap rounded-md px-2 font-medium leading-snug", outsideMode === mode ? "bg-white text-gray-900 shadow-sm dark:bg-night-750 dark:text-zinc-50" : "text-gray-500 dark:text-zinc-400")}>
                    {mode === "PAID" ? "Paid now" : "Owe them"}
                  </button>
                ))}
              </div>
              {outsideMode === "PAID" && (
                <div><span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">Paid out of</span><Select aria-label="Paid out of" className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={outsideWalletId} onChange={(event) => setOutsideWalletId(event.target.value)}>
                  <option value="">Choose…</option>
                  {wallets.filter((wallet) => wallet.currency === cur).map((wallet) => (
                    <option key={wallet.id} value={wallet.id}>{wallet.name} ({fmtMoney(wallet.currentBalance)})</option>
                  ))}
                </Select></div>
              )}
              <div><span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">{outsideMode === "OWE" ? "Shop owed (Credit & Payable)" : "Shop name (optional)"}</span><Input aria-label={outsideMode === "OWE" ? "Shop owed (Credit & Payable)" : "Shop name (optional)"} className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={outsideShop} onChange={(event) => setOutsideShop(event.target.value)} /></div>
              <p className="text-[11px] text-gray-500 dark:text-zinc-400">{"Profit on these = selling price − the other shop's price."}</p>
            </div>
          )}

          <div className="space-y-2 border-t border-gray-100 pt-2 dark:border-night-750">
            <div className="flex items-end gap-1.5">
              <div className="min-w-0 flex-1">
                <span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">Customer</span>
                <Select aria-label="Customer" className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                  <option value="">Walk-in customer</option>
                  {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
                </Select>
              </div>
              {hasPerm("customer.manage") && (
                <Button variant="secondary" size="sm" className="h-9 shrink-0 px-2.5" onClick={() => setNewCustomer({ name: "", phone: "" })} aria-label="New customer">
                  <Plus size={16} />
                </Button>
              )}
            </div>
            <div data-no-i18n className="flex gap-1 rounded-lg bg-gray-100 p-0.5 text-xs dark:bg-night-800">
              {([
                ["full", { en: "Full", mm: "အပြည့်", th: "เต็ม" }, { en: "Full payment", mm: "အပြည့်ပေးချေမည်", th: "ชำระเต็มจำนวน" }, "bg-emerald-600 text-white"],
                ["partial", { en: "Partial", mm: "တစ်စိတ်တစ်ပိုင်း", th: "บางส่วน" }, { en: "Partial payment", mm: "တစ်စိတ်တစ်ပိုင်း ပေးချေမည်", th: "ชำระบางส่วน" }, "bg-brand-600 text-white"],
                ["credit", { en: "Credit", mm: "အကြွေး", th: "เครดิต" }, { en: "Credit", mm: "အကြွေးဖြင့် ရောင်းမည်", th: "ขายเชื่อ" }, "bg-amber-600 text-white"],
              ] as const).map(([mode, label, fullLabel, on]) => (
                <button key={mode} type="button" aria-label={fullLabel[language]} aria-pressed={payMode === mode} onClick={() => setPayMode(mode)} className={cn("h-9 min-w-0 flex-1 truncate whitespace-nowrap rounded-md px-1 font-semibold leading-none", payMode === mode ? `${on} shadow` : "text-gray-600 dark:text-zinc-300")}>
                  {label[language]}
                </button>
              ))}
            </div>
            {payMode === "partial" && <div><span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">Amount received now</span><Input aria-label="Amount received now" className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={partialAmount} onChange={(event) => setPartialAmount(event.target.value)} inputMode="decimal" /></div>}
            {partialOver && <p className="text-xs font-medium text-red-600 dark:text-red-400">{`Amount received now is more than the total (${goodsDue.toLocaleString()} MMK). Lower it, or choose Full.`}</p>}
            {payMode === "full" && (
              <>
                <div><span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">Cash received (optional)</span><Input aria-label="Cash received (optional)" className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={cashReceived} onChange={(event) => setCashReceived(event.target.value)} inputMode="decimal" /></div>
                <div className="flex flex-wrap gap-1">
                  {cashSuggestions(total).map((amount) => (
                    <button key={amount} type="button" onClick={() => setCashReceived(amount.toString())} className="flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 px-2 text-xs tabular-nums dark:border-night-700">
                      {amount.toLocaleString()}
                    </button>
                  ))}
                </div>
                {cashReceived && received < total && <p className="text-xs text-red-600 dark:text-red-400">Cash received is less than the total.</p>}
                {cashReceived && received >= total && <p className="text-xs font-semibold text-green-600 dark:text-green-400">Change: {change.toLocaleString()} MMK</p>}
              </>
            )}
            {paidAmount > 0 && (
              <div>
                <span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">{split ? "First wallet" : "Receive into wallet"}</span>
                <Select aria-label={split ? "First wallet" : "Receive into wallet"} className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={walletId} onChange={(event) => setWalletId(event.target.value)}>
                  {wallets.filter((wallet) => wallet.currency === cur).map((wallet) => (
                    <option key={wallet.id} value={wallet.id}>{wallet.name} ({fmtMoney(wallet.currentBalance)})</option>
                  ))}
                </Select>
                {/* The chosen wallet, coloured, so the wrong account is spotted before saving. */}
                {(() => { const w = wallets.find((x) => x.id === walletId); return w ? (
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-600 dark:text-zinc-300"><BrandChip name={w.name} logo={w.logoUrl} color={w.color} size="sm" /><span className="font-medium">{w.name}</span></div>
                ) : null; })()}
              </div>
            )}
            {paidAmount > 0 && !splitOn && (
              <button type="button" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-md px-1 text-xs font-medium text-brand-600 dark:text-brand-300 hover:underline" onClick={() => {
                setSplitOn(true);
                setWallet2Id(wallets.find((w) => w.currency === cur && w.id !== walletId)?.id ?? "");
                setSplitAmount(String(Math.round(paidAmount / 2)));
              }}>
                Split into two wallets
              </button>
            )}
            {split && (
              <div className="space-y-1.5 rounded-lg border border-gray-200 p-2 dark:border-night-700">
                <div className="grid grid-cols-2 gap-1.5">
                  <div className="min-w-0"><span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">Second wallet</span>
                  <Select aria-label="Second wallet" className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={wallet2Id} onChange={(event) => setWallet2Id(event.target.value)}>
                    <option value="">Choose…</option>
                    {wallets.filter((wallet) => wallet.currency === cur && wallet.id !== walletId).map((wallet) => (
                      <option key={wallet.id} value={wallet.id}>{wallet.name}</option>
                    ))}
                  </Select></div>
                  <div className="min-w-0"><span className="mb-0.5 block text-xs font-medium text-gray-600 dark:text-zinc-400">Amount</span>
                  <Input aria-label="Amount" className="h-9! min-h-9! px-2.5! py-1! text-sm! sm:min-h-9!" value={splitAmount} onChange={(event) => setSplitAmount(event.target.value)} inputMode="decimal" /></div>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-500 dark:text-zinc-400">First wallet gets <b className="tabular-nums text-gray-800 dark:text-zinc-200">{part1.toLocaleString()}</b> MMK</span>
                  <button type="button" className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-md px-1 font-medium text-gray-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400" onClick={() => setSplitOn(false)}>Remove split</button>
                </div>
                {!splitOk && <p className="text-xs text-red-600 dark:text-red-400">Choose a second wallet and an amount less than {paidAmount.toLocaleString()}.</p>}
              </div>
            )}
            {creditAmount > 0 && (
              <p className={cn("text-xs", customerId ? "text-amber-600 dark:text-amber-400" : "text-red-600 dark:text-red-400")}>
                {customerId
                  ? `${customers.find((c) => c.id === customerId)?.name ?? "The customer"} will owe ${creditAmount.toLocaleString()} MMK.`
                  : `Choose a customer above. ${creditAmount.toLocaleString()} MMK will be owed.`}
              </p>
            )}
          </div>

          </div>

          {/* Pinned foot: subtotal, discount, total and the button, always on screen. */}
          <div className="shrink-0 space-y-1.5 border-t border-gray-200 bg-gray-50/80 p-2.5 dark:border-night-750 dark:bg-night-900/60 sm:p-3">
            <div className="flex items-center justify-between gap-2 text-xs text-gray-600 dark:text-zinc-400">
              <span>Subtotal <b className="tabular-nums text-gray-900 dark:text-zinc-100">{subtotal.toLocaleString()}</b></span>
              <label className="flex items-center gap-1.5">
                Discount
                <input value={discount} onChange={(event) => setDiscount(event.target.value)} className="h-9 w-24 rounded-md border border-gray-300 bg-white px-2 text-right text-xs tabular-nums text-gray-900 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100" inputMode="decimal" />
              </label>
            </div>
            {taxSettings.enabled && (
              <div className="flex items-center justify-between gap-2 text-xs text-gray-600 dark:text-zinc-400">
                <label className="flex min-h-9 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={applyTax}
                    onChange={(event) => setApplyTax(event.target.checked)}
                    className="h-4 w-4 shrink-0 accent-brand-600"
                  />
                  <span data-no-i18n>{taxSettings.name} {taxSettings.rate}% ထည့်မည်</span>
                </label>
                <b className="shrink-0 tabular-nums text-gray-900 dark:text-zinc-100">
                  {taxApplied
                    ? `${taxSettings.mode === "EXCLUSIVE" ? "+" : ""}${taxAmount.toLocaleString()}${taxSettings.mode === "INCLUSIVE" ? " (ပါပြီး)" : ""}`
                    : "0"}
                </b>
              </div>
            )}
            {disc > goodsSubtotal && <p className="text-xs text-red-600 dark:text-red-400">Discount cannot exceed subtotal.</p>}
            {zeroPriced.length > 0 && <p className="text-xs font-medium text-amber-600 dark:text-amber-400">Some items are priced at 0 and will be given free. Check the prices before completing the sale.</p>}
            {missingImei && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                <span>Pick the IMEI for</span> <span>{missingImei.item.name}</span>
              </p>
            )}
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium uppercase tracking-wide text-gray-500 dark:text-zinc-400">Total</div>
                <div className="truncate text-lg font-bold leading-tight tabular-nums text-brand-600 dark:text-brand-300">{total.toLocaleString()} <span className="text-xs font-semibold text-gray-500 dark:text-zinc-400">MMK</span></div>
              </div>
              <Button className="min-h-10 shrink-0 px-4" disabled={busy || !canCheckout} onClick={() => setReviewOpen(true)}>
                Review sale
              </Button>
            </div>
          </div>
        </div>

        </div>
      </div>

      <Modal open={Boolean(restockFor)} onClose={() => setRestockFor(null)} title="လက်ကျန် ထည့်မည်" footer={restockFor && <>
          <Button variant="secondary" onClick={() => setRestockFor(null)}>မလုပ်တော့ပါ</Button>
          <Button disabled={restockBusy || (restockFor.trackSerial ? !restockImeis.trim() : !(parseInt(restockQty) > 0))} onClick={async () => {
            const imeis = restockFor.trackSerial
              ? [...new Set(restockImeis.split(/[\s,]+/).map((x) => x.replace(/-/g, "").toUpperCase()).filter(Boolean))]
              : undefined;
            const qty = imeis ? imeis.length : parseInt(restockQty) || 0;
            if (!qty || !defaultBranchId) return;
            setRestockBusy(true);
            try {
              const res = await api<{ qtyAfter: number }>("/api/v1/stock", { method: "POST", body: { itemId: restockFor.id, branchId: defaultBranchId, quantity: qty, reasonType: "CORRECTION", reason: "POS မှ လက်ကျန် ထည့်ခြင်း", imeis } });
              // Trust the server's qtyAfter, not local arithmetic: a stale or negative
              // local level would otherwise leave stockOf() at 0 and block the sale.
              const levels = restockFor.stockLevels.some((l) => l.branchId === defaultBranchId)
                ? restockFor.stockLevels.map((l) => l.branchId === defaultBranchId ? { ...l, quantity: res.qtyAfter } : l)
                : [...restockFor.stockLevels, { branchId: defaultBranchId, quantity: res.qtyAfter }];
              const item = { ...restockFor, stockLevels: levels };
              setItems((cur) => (cur ?? []).map((it) => it.id === item.id ? item : it));
              // Cart lines hold an item snapshot; refresh it or quantity caps stay at the old 0.
              setCarts((all) => all.map((entry) => ({ ...entry, lines: entry.lines.map((l) => l.item.id === item.id ? { ...l, item } : l) })));
              if (imeis?.length) setShelfImeis((map) => new Map(map).set(item.id, [...new Set([...(map.get(item.id) ?? []), ...imeis])]));
              setRestockFor(null);
              push("လက်ကျန် ထည့်ပြီးပါပြီ");
              if (imeis?.length) imeis.forEach((imei) => addToCart(item, imei));
              else addToCart(item);
            } catch (e) { push(e instanceof Error ? e.message : "Failed", "error"); }
            finally { setRestockBusy(false); }
          }}>ထည့်ပြီး ရောင်းမည်</Button>
        </>}>
        {restockFor && <div className="space-y-2">
          <p className="text-sm">{restockFor.name} — လက်ကျန် ကုန်နေပါတယ်။</p>
          {restockFor.trackSerial
            ? <Input label="IMEI (တစ်လုံးချင်း)" value={restockImeis} onChange={(e) => setRestockImeis(e.target.value)} autoFocus placeholder="IMEI ရိုက်ထည့်ပါ" />
            : <Input label="ထည့်မည့် အရေအတွက်" type="number" min={1} inputMode="numeric" value={restockQty} onChange={(e) => setRestockQty(e.target.value)} autoFocus />}
        </div>}
      </Modal>
      <Modal open={Boolean(outsideForm)} onClose={() => setOutsideForm(null)} title="Outside item" footer={outsideForm && <>
          <Button variant="secondary" onClick={() => setOutsideForm(null)}>Cancel</Button>
          <Button onClick={addOutside} disabled={!outsideForm.name.trim() || readAmount(outsideForm.price) <= 0 || readAmount(outsideForm.cost) < 0}>Add to cart</Button>
        </>}>
        {outsideForm && (() => {
          const price = readAmount(outsideForm.price);
          const cost = readAmount(outsideForm.cost);
          const qty = Math.max(1, Math.round(readAmount(outsideForm.quantity)) || 1);
          return (
            <div className="space-y-2">
              <p className="text-xs leading-snug text-gray-500 dark:text-zinc-400">{"Not in stock here: fetched from another shop for this sale. Nothing comes off the shelf; the profit is the selling price less the other shop's best price."}</p>
              <Input label="Item name" value={outsideForm.name} autoFocus onChange={(e) => setOutsideForm({ ...outsideForm, name: e.target.value })} />
              {/* A phone gets the warranty picker in the cart, and its warranty card (phone shops only). */}
              {phoneShop && <Select label="What is it?" value={outsideForm.kind} onChange={(e) => setOutsideForm({ ...outsideForm, kind: e.target.value as OutsideKind })}>
                <option value="">Other item</option>
                <option value="NEW">Phone — new (warranty card)</option>
                <option value="SECOND">Phone — second-hand (warranty card)</option>
              </Select>}
              <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-2">
                <Input label="Qty" value={outsideForm.quantity} inputMode="numeric" onChange={(e) => setOutsideForm({ ...outsideForm, quantity: e.target.value })} />
                <Input label="Selling price" value={outsideForm.price} inputMode="decimal" onChange={(e) => setOutsideForm({ ...outsideForm, price: e.target.value })} />
                <Input label="Best price (other shop)" value={outsideForm.cost} inputMode="decimal" onChange={(e) => setOutsideForm({ ...outsideForm, cost: e.target.value })} />
              </div>
              {price > 0 && (
                <div className={cn("flex justify-between text-sm", price - cost < 0 ? "text-red-600 dark:text-red-400" : "text-brand-600 dark:text-brand-300")}>
                  <span>Profit</span><b className="tabular-nums">{((price - cost) * qty).toLocaleString()} MMK</b>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal open={Boolean(newCustomer)} onClose={() => setNewCustomer(null)} title="New customer" footer={newCustomer && <>
          <Button variant="secondary" onClick={() => setNewCustomer(null)}>Cancel</Button>
          <Button onClick={addCustomer} disabled={busy || !newCustomer.name.trim()}>Add</Button>
        </>}>
        {newCustomer && (
          <div className="space-y-2">
            <Input label="Name" value={newCustomer.name} autoFocus onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} />
            <Input label="Phone" value={newCustomer.phone} inputMode="tel" onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} />
          </div>
        )}
      </Modal>

      <Modal open={Boolean(picking)} onClose={() => setPicking(null)} title={picking?.model ?? ""}>
        {picking && (
          <div className="divide-y divide-gray-100 dark:divide-night-750">
            {picking.items.map((it) => {
              const left = stockOf(it) - inCart(it.id);
              return (
                <button
                  key={it.id}
                  type="button"
                  disabled={left <= 0}
                  onClick={() => { addToCart(it); setPicking(null); }}
                  className="flex min-h-11 w-full items-center gap-2 px-1.5 py-1.5 text-left hover:bg-gray-50 disabled:opacity-40 dark:hover:bg-night-800"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{variantLabel(it)}</span>
                    <span className="block truncate text-[11px] text-gray-500 dark:text-zinc-400">{it.sku}</span>
                  </span>
                  <span className={cn("shrink-0 whitespace-nowrap text-xs tabular-nums", left <= 2 ? "font-medium text-amber-600 dark:text-amber-400" : "text-gray-500 dark:text-zinc-400")}>{stockLabel(left)}</span>
                  <b className="w-24 shrink-0 text-right text-sm tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(it.sellingPrice)}</b>
                </button>
              );
            })}
          </div>
        )}
      </Modal>

      <Modal open={reviewOpen} onClose={() => setReviewOpen(false)} title="Review sale" footer={<>
          <Button variant="secondary" className="flex-1 sm:flex-none sm:min-w-28" disabled={busy} onClick={() => setReviewOpen(false)}>Back</Button>
          <Button className="flex-1 sm:flex-none sm:min-w-36" disabled={busy} onClick={checkout}>{busy ? "Processing..." : "Complete sale"}</Button>
        </>}>
        <div className="space-y-3">
          <div className="max-h-52 space-y-1.5 overflow-y-auto text-sm tabular-nums">
            {cart.map((line) => (
              <div key={line.item.id} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{line.item.name} × {line.quantity}</span>
                <b className="shrink-0 tabular-nums">{(line.unitPrice * line.quantity).toLocaleString()} MMK</b>
              </div>
            ))}
          </div>
          <div className="space-y-1 border-t border-gray-200 pt-2 text-sm tabular-nums dark:border-night-700">
            {taxApplied && <>
              <div className="flex justify-between"><span>Subtotal</span><span>{subtotal.toLocaleString()} MMK</span></div>
              {disc > 0 && <div className="flex justify-between"><span>Discount</span><span>-{disc.toLocaleString()} MMK</span></div>}
              <div className="flex justify-between">
                <span data-no-i18n>{taxSettings.name} {taxSettings.rate}%{taxSettings.mode === "INCLUSIVE" ? " (ပါပြီး)" : ""}</span>
                <span>{taxSettings.mode === "EXCLUSIVE" ? "+" : ""}{taxAmount.toLocaleString()} MMK</span>
              </div>
            </>}
            <div className="flex justify-between"><span>Total</span><b>{total.toLocaleString()} MMK</b></div>
            <div className="flex justify-between"><span>Received</span><b>{paidAmount.toLocaleString()} MMK</b></div>
            {split && (
              <div className="space-y-0.5 pl-3 text-xs text-gray-500 dark:text-zinc-400">
                <div className="flex justify-between"><span>{wallets.find((w) => w.id === walletId)?.name}</span><span className="tabular-nums">{part1.toLocaleString()}</span></div>
                <div className="flex justify-between"><span>{wallets.find((w) => w.id === wallet2Id)?.name}</span><span className="tabular-nums">{part2.toLocaleString()}</span></div>
              </div>
            )}
            <div className="flex justify-between"><span>Customer</span><b>{customers.find((c) => c.id === customerId)?.name ?? "Walk-in customer"}</b></div>
            {creditAmount > 0 && <div className="flex justify-between text-amber-600 dark:text-amber-400"><span>Customer owes</span><b>{creditAmount.toLocaleString()} MMK</b></div>}
            {outsideCost > 0 && (
              <div className="flex justify-between text-amber-700 dark:text-amber-300">
                <span>{outsideMode === "PAID" ? `Paid to other shop (${wallets.find((w) => w.id === outsideWalletId)?.name ?? ""})` : `Owed to ${outsideShop.trim()}`}</span>
                <b>{outsideCost.toLocaleString()} MMK</b>
              </div>
            )}
            {change > 0 && <div className="flex justify-between text-green-600 dark:text-green-400"><span>Change</span><b>{change.toLocaleString()} MMK</b></div>}
          </div>
          {zeroPriced.length > 0 && <p className="rounded-md bg-amber-50 p-2 text-sm font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Some items are priced at 0 and will be given free. Check the prices before completing the sale.</p>}
        </div>
      </Modal>

      {/* Closing this clears the slip too. It is kept in the document for the print
          stylesheet to find, so leaving it behind would mean a later print of any other
          page quietly produced the last customer's receipt. */}
      <Modal open={Boolean(lastSale) && !cardFor} onClose={closeSaleComplete} title="Sale complete">
        {lastSale && (
          <div className="space-y-3 text-center">
            <CheckCircle2 className="mx-auto text-brand-600 dark:text-brand-300" size={40} />
            <div>
              <p className="font-mono text-lg font-bold">{lastSale.txnNo}</p>
              <p className="mt-1 text-xl font-bold tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(lastSale.total)} MMK</p>
            </div>
            {lastSale.offline && (
              <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                {"Saved on this device. It is recorded in the shop's books when it is sent (Sync)."}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => receipt && printSaleReceipt(receipt)} disabled={!receipt}>
                <Printer size={16} className="mr-1 inline" />Print slip
              </Button>
              <Button onClick={() => { closeSaleComplete(); searchRef.current?.focus(); }}>New sale</Button>
            </div>
            {receipt && warrantyLines(receipt).length > 0 && (
              <Button variant="secondary" className="w-full" onClick={() => setCardFor(receipt)}>
                <ShieldCheck size={16} className="mr-1 inline text-brand-600 dark:text-brand-300" />Warranty card
              </Button>
            )}
          </div>
        )}
      </Modal>
      <WarrantyCardDialog receipt={cardFor} onClose={() => setCardFor(null)} settings={warrantySettings} />
      <Modal open={Boolean(newBarcode)} onClose={() => setNewBarcode(null)} title="New barcode" footer={
          <Button variant="secondary" onClick={() => setNewBarcode(null)}>Cancel</Button>
        }>
        {newBarcode && (() => {
          const needle = barcodeSearch.trim().toLowerCase();
          const matches = (items ?? [])
            .filter((it) => !needle || itemMatchesQuery(needle, it))
            .slice(0, 30);
          return (
            <div className="space-y-2">
              <p className="text-sm leading-snug text-gray-600 dark:text-zinc-300">
                <span>{"No item has this barcode yet:"}</span> <b className="font-mono">{newBarcode}</b>
              </p>
              <p className="text-xs text-gray-500 dark:text-zinc-400">{"Pick the product it belongs to. It is saved on that item, so the next scan finds it."}</p>
              <Input label="Find the item" value={barcodeSearch} autoFocus onChange={(e) => setBarcodeSearch(e.target.value)} />
              <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-md border border-gray-200 dark:divide-night-750 dark:border-night-750">
                {matches.map((it) => (
                  <li key={it.id}>
                    <button type="button" onClick={() => void saveBarcode(it)} className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-brand-50 dark:hover:bg-night-800">
                      <span className="min-w-0 truncate">{it.name}</span>
                      {it.barcode && <span className="shrink-0 text-[11px] text-gray-500 dark:text-zinc-400">Adds another barcode</span>}
                    </button>
                  </li>
                ))}
                {matches.length === 0 && <li className="px-3 py-3 text-center text-sm text-gray-500 dark:text-zinc-400">{"No item found"}</li>}
              </ul>
            </div>
          );
        })()}
      </Modal>
      {/* The camera stays open across scans: a basket is many items, and closing it after
          each one would mean re-opening it for every single line. */}
      <BarcodeScannerModal
        open={scanning}
        onClose={() => setScanning(false)}
        title="Scan items into the sale"
        onScan={(code) => {
          if (!addByCode(code)) {
            void openRepairByCode(code).then((found) => {
              if (found) setScanning(false);
              else if (offerBarcode(code)) setScanning(false);
              else push(`No item with code ${code}`, "error");
            });
          }
          return true;
        }}
      />
      {handBack && <RepairHandBack job={handBack} wallets={wallets} autoCollect defaultWalletId={walletId} onClose={() => setHandBack(null)} />}
      {receipt && <SaleReceipt data={receipt} />}
      {/* Phones: the cart is below the products, so a bar above the bottom menu says what is
          in it and takes the cashier there. It bounces each time something is added. */}
      {cart.length > 0 && (
        <button
          type="button"
          onClick={() => document.getElementById("pos-cart")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="no-print fixed inset-x-3 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-30 flex min-h-11 items-center gap-2 rounded-xl bg-brand-600 px-3 py-2 text-white shadow-lg lg:hidden"
        >
          <span key={bump} className="animate-cart-bump relative">
            <ShoppingCart size={22} />
            <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-white">
              {cart.reduce((sum, line) => sum + line.quantity, 0)}
            </span>
          </span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block text-[11px] opacity-80">Cart</span>
            <span className="block truncate text-base font-bold tabular-nums">{total.toLocaleString()} MMK</span>
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-lg bg-white/20 px-2.5 py-1.5 text-sm font-semibold">View cart ↓</span>
        </button>
      )}
    </div>
  );
}
