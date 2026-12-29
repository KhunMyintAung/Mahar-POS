"use client";

import { UNLIMITED_STOCK } from "@/lib/unlimitedStock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Copy, ExternalLink, Eye, EyeOff, ImagePlus, MapPin, Phone, RefreshCw, Search, ShoppingCart, Star, Trash2, X } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { resizeImage } from "@/lib/imageResize";
import { Button, Card, Empty, Input, Spinner, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { PageActions, PageHeader } from "@/components/PageHeader";
import { Pager, usePaged } from "@/components/Pager";
import { matchesWords } from "@/lib/searchWords";
import { imageThumbUrl, type ItemImageRef } from "@/lib/itemImageUrl";

/** Online ဆိုင်: ဆိုင်၏ public စာမျက်နှာမှ ဝယ်သူများ ပို့သော အော်ဒါများ၊ ထိုစာမျက်နှာတွင်
 *  ပြထားသော ပစ္စည်းများနှင့် ဓာတ်ပုံများ၊ ဆိုင် လိပ်စာနှင့် စာသားများ။ */

interface OrderLine { id: string; itemId: string; name: string; quantity: number; unitPrice: string }
interface Order {
  id: string; orderNo: string; status: "NEW" | "CONFIRMED" | "COMPLETED" | "CANCELLED";
  customerName: string; customerPhone: string; address: string | null; note: string | null;
  total: string; saleId: string | null; createdAt: string; lines: OrderLine[];
}
interface Product {
  id: string; name: string; sku: string; price: string; onlineVisible: boolean;
  description: string; category: string; stock: number; images: ItemImageRef[];
}
interface ShopSettings {
  slug: string; suggestedSlug: string; shopPhone: string;
  enabled: boolean; intro: string; delivery: string; payment: string; phone: string;
  mapUrl: string; links: Record<LinkKind, string>; gameTopupUrl: string;
  hasLocation: boolean; hasAddress: boolean; cover: string;
}
/** Tab များပေါ်က အရေအတွက် — list ဒေတာကပဲ လာသည်၊ tab တစ်ခုခုတွင် ပြောင်းလျှင် ဒီမှာပါ လိုက်ပြောင်းသည်။ */
interface ShopCounts { newOrders: number | null; totalOrders: number | null; visibleProducts: number | null; totalProducts: number | null }

type LinkKind = "facebook" | "messenger" | "telegram" | "viber" | "tiktok";
const LINK_FIELDS: [LinkKind, string, string][] = [
  ["facebook", "Facebook", "facebook.com/yourpage"],
  ["messenger", "Messenger", "m.me/yourpage"],
  ["telegram", "Telegram", "@yourshop or t.me/yourshop"],
  ["viber", "Viber", "09…"],
  ["tiktok", "TikTok", "@yourshop"],
];

const TABS = [["orders", "အော်ဒါများ"], ["products", "ပစ္စည်းများ"], ["settings", "ဆိုင် ဆက်တင်"]] as const;
type Tab = (typeof TABS)[number][0];

const STATUS: Record<Order["status"], { label: string; tone: string }> = {
  NEW: { label: "အသစ်", tone: "bg-amber-100 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" },
  CONFIRMED: { label: "အတည်ပြုပြီး", tone: "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" },
  COMPLETED: { label: "ပြီးစီးပြီး", tone: "bg-brand-100 text-brand-800 dark:bg-brand-500/15 dark:text-brand-300" },
  CANCELLED: { label: "ပယ်ဖျက်ပြီး", tone: "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-400" },
};

const imageUrl = (im: ItemImageRef, width = 1200) => imageThumbUrl(im.url, width);
const field = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 sm:text-sm";
const selectField = "min-h-9 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-[13px] text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-750 dark:bg-night-850 dark:text-zinc-100 sm:text-sm";
const digits = (s: string) => s.replace(/\D/g, "");

/** စာမျက်နှာအရွယ်အစားအလိုက် တစ်မျက်နှာလျှင် ပြမည့် အရေအတွက် (ဖုန်းတွင် နည်းနည်း)။ */
function usePageSize() {
  const [size, setSize] = useState(20);
  useEffect(() => {
    const fit = () => setSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return size;
}

/** စစ်ထုတ်ရန် chip — အရေအတွက်ပါ တွဲပြသည်၊ နှိပ်ရန် အမြင့် ၃၆px အနည်းဆုံး။ */
function FilterChip({ active, label, count, onClick }: { active: boolean; label: string; count?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn("flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] font-medium sm:text-sm", active ? "border-brand-600 bg-brand-600 text-white" : "border-gray-200 bg-white text-gray-700 dark:border-night-750 dark:bg-night-850 dark:text-zinc-200")}
    >
      {label}
      {count !== undefined && <span className={cn("rounded-full px-1.5 text-xs leading-tight tabular-nums", active ? "bg-white/25" : "bg-gray-100 dark:bg-night-800")}>{count}</span>}
    </button>
  );
}

function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="relative min-w-0 flex-1">
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} className={cn(field, "min-h-9 py-1.5 pl-9 pr-9")} />
      {value && (
        <button type="button" aria-label="ရှာထားသည် ဖျက်မည်" onClick={() => onChange("")} className="absolute right-0.5 top-1/2 flex min-h-9 min-w-9 -translate-y-1/2 items-center justify-center rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200">
          <X size={16} />
        </button>
      )}
    </label>
  );
}

function RefreshButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label="ပြန်ဖတ်မည်" title="ပြန်ဖတ်မည်" disabled={busy} onClick={onClick} className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-600 disabled:opacity-50 dark:border-night-750 dark:bg-night-850 dark:text-zinc-300">
      <RefreshCw size={16} className={busy ? "animate-spin" : undefined} />
    </button>
  );
}

/** ဆိုင် link: live app တွင် မျှဝေရန် link သည် တိုသော maharpos.shop လိပ်စာ ဖြစ်သည်။ */
function shopLink(slug: string) {
  const origin = typeof window === "undefined" ? "" : window.location.hostname === "app.maharpos.shop" ? "https://maharpos.shop" : window.location.origin;
  return `${origin}/shop/${slug}`;
}

/** Link ကူးရန် ခလုတ် — ကူးပြီးကြောင်း ခလုတ်ပေါ်တွင်ပင် ခဏ ပြသည်။ */
function CopyLinkButton({ link, compact }: { link: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const { push } = useToast();
  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      push("Link ကူး၍ မရပါ။ Link ကို ကိုယ်တိုင် ကူးပါ။", "error");
    }
  }
  return compact ? (
    <button type="button" onClick={copy} aria-label="ဆိုင် link ကူးရန်" title="ဆိုင် link ကူးရန်" className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg text-brand-600 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-500/10">
      {copied ? <Check size={16} className="text-brand-600 dark:text-brand-300" /> : <Copy size={16} />}
    </button>
  ) : (
    <Button size="sm" variant="secondary" onClick={copy}>
      {copied ? <Check size={14} className="mr-1 inline text-brand-600 dark:text-brand-300" /> : <Copy size={14} className="mr-1 inline" />}
      {copied ? "ကူးပြီး" : "Link ကူးမည်"}
    </Button>
  );
}

export default function OnlineShopPage() {
  const [tab, setTab] = useState<Tab>("orders");
  // ဆက်တင်ကို ဒီမှာ တစ်ခါတည်း ဖတ်ထားသည် — ဆိုင် ဖွင့်ထား/ပိတ်ထားသည်ကို tab တိုင်းတွင် ပြနိုင်ရန်နှင့်
  // ဆက်တင် tab တွင် မသိမ်းရသေးသော ပြင်ဆင်မှုကို သိရှိနိုင်ရန်။ `saved` က server ပေါ်က တန်ဖိုး၊
  // `cfg` က ပြင်နေဆဲ မူကြမ်း ဖြစ်သည်။
  const [cfg, setCfg] = useState<ShopSettings | null>(null);
  const [saved, setSaved] = useState<ShopSettings | null>(null);
  const [cfgError, setCfgError] = useState("");
  const [counts, setCounts] = useState<ShopCounts>({ newOrders: null, totalOrders: null, visibleProducts: null, totalProducts: null });

  const loadSettings = useCallback(() => {
    api<ShopSettings>("/api/v1/online-shop/settings")
      .then((c) => { setSaved(c); setCfg(c.slug ? c : { ...c, slug: c.suggestedSlug }); })
      // Toast မပြပါ — အော်ဒါသာ ကြည့်ခွင့်ရှိသူ (item.view မရှိ) အတွက် အနှောင့်အယှက် မဖြစ်စေရန်။
      // အမှားကို ဆက်တင် tab ဖွင့်မှသာ ပြသည်။
      .catch((e) => { setCfgError(e instanceof Error ? e.message : "ဖတ်၍ မရပါ"); });
  }, []);
  useEffect(loadSettings, [loadSettings]);
  // Retrying clears the error first, so the settings tab shows the spinner while it
  // loads again. (The first load needs no clearing: the error starts empty, and
  // clearing it inside loadSettings would be a synchronous setState in the effect.)
  const retrySettings = useCallback(() => {
    setCfgError("");
    loadSettings();
  }, [loadSettings]);

  // Tab အရေအတွက်များ: အစတွင် တစ်ခါ ဖတ်ပြီး၊ tab ထဲတွင် ပြောင်းတိုင်း tab က ပြန်ပြောသည်။
  // ခွင့်ပြုချက် မရှိသော ဘက်ကို တိတ်တိတ် ကျော်သည် (အရေအတွက် မပြရုံသာ)။
  useEffect(() => {
    api<{ orders: Order[] }>("/api/v1/online-shop/orders?pageSize=1000")
      .then((d) => setCounts((c) => ({ ...c, newOrders: d.orders.filter((o) => o.status === "NEW").length, totalOrders: d.orders.length })))
      .catch(() => {});
    api<{ items: Product[] }>("/api/v1/online-shop/products")
      .then((d) => setCounts((c) => ({ ...c, visibleProducts: d.items.filter((i) => i.onlineVisible).length, totalProducts: d.items.length })))
      .catch(() => {});
  }, []);
  const reportOrders = useCallback((newOrders: number, totalOrders: number) => {
    setCounts((c) => (c.newOrders === newOrders && c.totalOrders === totalOrders ? c : { ...c, newOrders, totalOrders }));
  }, []);
  const reportProducts = useCallback((visibleProducts: number, totalProducts: number) => {
    setCounts((c) => (c.visibleProducts === visibleProducts && c.totalProducts === totalProducts ? c : { ...c, visibleProducts, totalProducts }));
  }, []);

  const dirty = !!cfg && !!saved && JSON.stringify(editable(cfg)) !== JSON.stringify(editable(saved));

  return (
    <div className="mx-auto max-w-5xl space-y-2.5">
      <PageHeader title={<>Online ဆိုင်</>} />
      {saved && <ShopStatusStrip saved={saved} dirty={dirty} onGoSettings={() => setTab("settings")} />}
      <div className="flex gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1 dark:bg-night-800" role="tablist" aria-label="Online ဆိုင်">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn("flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] font-medium sm:px-3 sm:text-sm", tab === key ? "bg-white text-brand-700 shadow dark:bg-night-700 dark:text-brand-300" : "text-gray-600 dark:text-zinc-300")}
          >
            {label}
            {key === "orders" && counts.newOrders !== null && counts.newOrders > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-xs font-semibold leading-tight tabular-nums text-white" title={`အော်ဒါအသစ် ${counts.newOrders} ခု`}>{counts.newOrders}</span>
            )}
            {key === "products" && counts.visibleProducts !== null && counts.totalProducts !== null && (
              <span className="rounded-full bg-gray-200/80 px-1.5 text-xs leading-tight tabular-nums text-gray-600 dark:bg-night-800 dark:text-zinc-300" title={`ပြထားသည် ${counts.visibleProducts} / စုစုပေါင်း ${counts.totalProducts}`}>{counts.visibleProducts}/{counts.totalProducts}</span>
            )}
          </button>
        ))}
      </div>
      {tab === "orders" && <OrdersTab onGoSettings={() => setTab("settings")} onCounts={reportOrders} />}
      {tab === "products" && <ProductsTab onCounts={reportProducts} />}
      {tab === "settings" && (
        cfg && saved
          ? <SettingsTab cfg={cfg} setCfg={setCfg} saved={saved} setSaved={setSaved} dirty={dirty} onGoProducts={() => setTab("products")} />
          : cfgError
            ? <Empty message={`ဆိုင် ဆက်တင် ဖတ်၍ မရပါ — ${cfgError}`} actionLabel="ထပ်စမ်းမည်" onAction={retrySettings} />
            : <Spinner />
      )}
    </div>
  );
}

/** သိမ်းရမည့် အချက်များသာ — cover ဓာတ်ပုံက သူ့အလိုလို သိမ်းပြီးသား ဖြစ်သည်။ */
function editable(c: ShopSettings) {
  return { slug: c.slug, enabled: c.enabled, intro: c.intro, delivery: c.delivery, payment: c.payment, phone: c.phone, mapUrl: c.mapUrl, links: c.links, gameTopupUrl: c.gameTopupUrl };
}

/** တစ်ကြောင်းတည်း အခြေအနေ: ဆိုင် ဖွင့်ထား/ပိတ်ထား၊ link၊ ကူးရန်/ဖွင့်ရန်။ သိမ်းပြီးသား
 *  တန်ဖိုးကိုသာ ပြသည် — မူကြမ်း ပြင်ထားလျှင် မသိမ်းရသေးကြောင်း သတိပေးသည်။ */
function ShopStatusStrip({ saved, dirty, onGoSettings }: { saved: ShopSettings; dirty: boolean; onGoSettings: () => void }) {
  const live = saved.enabled && !!saved.slug;
  const link = saved.slug ? shopLink(saved.slug) : "";
  return (
    <div className={cn("flex min-h-10 items-center gap-2 rounded-xl border px-2.5 py-1 text-sm", live ? "border-brand-200 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10" : "border-gray-200 bg-white dark:border-night-750 dark:bg-night-850")}>
      <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", live ? "bg-brand-600" : "bg-gray-300 dark:bg-night-700")} />
      <span className="shrink-0 whitespace-nowrap font-medium">
        {!saved.slug ? "ဆိုင် မစရသေးပါ" : live ? "ဆိုင် ဖွင့်ထားသည်" : "ဆိုင် ပိတ်ထားသည်"}
      </span>
      {dirty && <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium leading-tight text-amber-800 [word-break:keep-all] dark:bg-amber-500/10 dark:text-amber-300">မသိမ်းရသေး</span>}
      {link && (
        <>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-gray-500 dark:text-zinc-400">{link}</span>
          <CopyLinkButton link={link} compact />
          <a href={link} target="_blank" rel="noreferrer" aria-label="ဆိုင် စာမျက်နှာ ဖွင့်ရန်" title="ဆိုင် စာမျက်နှာ ဖွင့်ရန်" className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg text-brand-600 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-500/10">
            <ExternalLink size={16} />
          </a>
        </>
      )}
      {!live && (
        <button type="button" onClick={onGoSettings} className="ml-auto min-h-9 shrink-0 whitespace-nowrap rounded-full bg-brand-600 px-3 text-sm font-semibold text-white">
          {saved.slug ? "ဆိုင် ဖွင့်ရန် ဆက်လုပ်မည်" : "စတင် သတ်မှတ်မည်"}
        </button>
      )}
    </div>
  );
}

/* ---------------- အော်ဒါများ ---------------- */

/** အော်ဒါကို POS cart ထဲ ထည့်သည် (POS က သူ၏ မပြီးသေးသော အရောင်းကို သိမ်းသည့်အတိုင်း) —
 *  POS ဖွင့်လျှင် ရောင်းရန် အသင့် ဖြစ်နေမည်။ POS တွင် cart ရှိနေလျှင် အရင် မေးသည်။ */
function putOrderInPos(key: string, order: Order): "ok" | "kept" | "failed" {
  try {
    const current = JSON.parse(localStorage.getItem(key) ?? "null") as {
      lines?: unknown[];
      carts?: { id: string; lines?: unknown[] }[];
    } | null;
    // POS holds up to four carts now: the order takes a free cart, never wiping a held sale.
    const held = current?.carts?.length ? current.carts : current?.lines?.length ? [{ ...current, id: "1", lines: current.lines }] : [];
    const orderCart = {
      lines: order.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitPrice: Number(BigInt(l.unitPrice)) / 100 })),
      discount: "0", walletId: "", splitOn: false, wallet2Id: "", splitAmount: "",
      customerId: "", payMode: "full", partialAmount: "", cashReceived: "",
      outsideMode: "PAID", outsideWalletId: "", outsideShop: "",
      onlineOrder: { id: order.id, orderNo: order.orderNo, customerName: order.customerName, customerPhone: order.customerPhone },
    };
    const free = held.find((entry) => !entry.lines?.length);
    const used = new Set(held.map((entry) => entry.id));
    const newId = ["1", "2", "3", "4"].find((n) => !used.has(n));
    if (!free && !newId && !window.confirm("POS ခြင်းတောင်း ၄ ခုလုံး ပြည့်နေသည်။ ပထမခြင်းတောင်းကို ဒီအော်ဒါဖြင့် အစားထိုးမလား?")) return "kept";
    const carts = free
      ? held.map((entry) => entry === free ? { ...entry, ...orderCart } : entry)
      : newId
        ? [...held, { id: newId, ...orderCart }].sort((a, b) => a.id.localeCompare(b.id))
        : held.map((entry, index) => index === 0 ? { ...entry, ...orderCart } : entry);
    const activeCartId = free?.id ?? newId ?? carts[0].id;
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), version: 2, activeCartId, carts }));
    return "ok";
  } catch {
    return "failed";
  }
}

type OrderFilter = "" | Order["status"];
type DateRange = "all" | "today" | "7" | "30" | "day";

/** ဒေသစံတော်ချိန် ရက်စွဲ (YYYY-MM-DD) — ရက်အလိုက် စစ်ရန်။ */
function localDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function OrdersTab({ onGoSettings, onCounts }: { onGoSettings: () => void; onCounts: (newOrders: number, total: number) => void }) {
  const cur = useCurrency();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<OrderFilter>("NEW");
  const [range, setRange] = useState<DateRange>("all");
  const [day, setDay] = useState(() => localDay(new Date()));
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { push } = useToast();
  const { me, hasPerm } = useAuth();
  const router = useRouter();
  const pageSize = usePageSize();

  // အားလုံးကို တစ်ခါတည်း ဖတ်ပြီး client ဘက်တွင် စစ်သည် — ရှာရန်/ရက်စွဲ စစ်ရန်နှင့်
  // chip အရေအတွက်များ list နှင့် အမြဲ ကိုက်ညီနေရန် (server က အများဆုံး ၁၀၀၀ ခု ပို့သည်)။
  const load = useCallback(() => {
    api<{ orders: Order[]; total?: number }>("/api/v1/online-shop/orders?pageSize=1000")
      .then((d) => { setOrders(d.orders); setOrdersTotal(d.total ?? d.orders.length); })
      .catch((e) => push(e instanceof Error ? e.message : "ဖတ်၍ မရပါ", "error"))
      .finally(() => setLoading(false));
  }, [push]);
  useEffect(load, [load]);

  const counts = useMemo(() => {
    const c: Record<OrderFilter, number> = { "": 0, NEW: 0, CONFIRMED: 0, COMPLETED: 0, CANCELLED: 0 };
    for (const o of orders ?? []) { c[""]++; c[o.status]++; }
    return c;
  }, [orders]);
  useEffect(() => { if (orders) onCounts(counts.NEW, counts[""]); }, [orders, counts, onCounts]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const needleDigits = digits(q);
    const today = localDay(new Date());
    const since = (days: number) => { const d = new Date(); d.setDate(d.getDate() - (days - 1)); return localDay(d); };
    return (orders ?? []).filter((o) => {
      if (filter && o.status !== filter) return false;
      const created = localDay(new Date(o.createdAt));
      if (range === "today" && created !== today) return false;
      if (range === "7" && created < since(7)) return false;
      if (range === "30" && created < since(30)) return false;
      if (range === "day" && day && created !== day) return false;
      if (!needle) return true;
      return matchesWords(needle, o.customerName, o.orderNo)
        || (needleDigits.length >= 3 && digits(o.customerPhone).includes(needleDigits));
    });
  }, [orders, q, filter, range, day]);
  const paged = usePaged(shown, [q, filter, range, day, pageSize], pageSize);

  async function setStatus(order: Order, status: Order["status"]) {
    setBusy(order.id);
    setOrders((list) => list?.map((o) => (o.id === order.id ? { ...o, status } : o)) ?? list);
    try {
      await api(`/api/v1/online-shop/orders/${order.id}`, { method: "PATCH", body: { status } });
      push(status === "CANCELLED" ? `${order.orderNo} ပယ်ဖျက်ပြီး` : `${order.orderNo} အတည်ပြုပြီး`);
    } catch (e) {
      setOrders((list) => list?.map((o) => (o.id === order.id ? { ...o, status: order.status } : o)) ?? list);
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    } finally {
      setBusy(null);
    }
  }

  function ringUp(order: Order) {
    const done = putOrderInPos(`mahar-pos:pos-draft:${me?.user.id ?? "anonymous"}`, order);
    if (done === "failed") push("POS ဖွင့်၍ မရပါ", "error");
    if (done === "ok") router.push("/pos");
  }

  const chips: [OrderFilter, string][] = [["NEW", "အသစ်"], ["CONFIRMED", "အတည်ပြုပြီး"], ["COMPLETED", "ပြီးစီးပြီး"], ["CANCELLED", "ပယ်ဖျက်ပြီး"], ["", "အားလုံး"]];
  const canAct = hasPerm("sale.create");
  const filtering = !!q.trim() || range !== "all";
  const clearFilters = () => { setQ(""); setRange("all"); setFilter(""); };
  const rowGrid = "grid grid-cols-[minmax(0,1fr)_auto_36px] items-center gap-x-2 md:grid-cols-[160px_minmax(0,1.2fr)_minmax(0,1fr)_104px_116px_36px]";

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="အမည် / ဖုန်း / အော်ဒါနံပါတ် ရှာရန်" label="အော်ဒါ ရှာရန်" />
        <label className="w-[118px] shrink-0 sm:w-36">
          <span className="sr-only">ရက်စွဲ စစ်ရန်</span>
          <select value={range} onChange={(e) => setRange(e.target.value as DateRange)} className={selectField}>
            <option value="all">ရက်အားလုံး</option>
            <option value="today">ယနေ့</option>
            <option value="7">၇ ရက်အတွင်း</option>
            <option value="30">၃၀ ရက်အတွင်း</option>
            <option value="day">ရက်ရွေးရန်</option>
          </select>
        </label>
        <RefreshButton busy={loading} onClick={() => { setLoading(true); load(); }} />
      </div>
      {range === "day" && (
        <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-zinc-300">
          ရက်စွဲ
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={cn(field, "min-h-9 w-auto py-1.5")} />
        </label>
      )}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {chips.map(([key, label]) => (
          <FilterChip key={label} active={filter === key} label={label} count={counts[key]} onClick={() => setFilter(key)} />
        ))}
      </div>

      {!orders ? <Spinner /> : orders.length === 0 ? (
        <Empty message="အော်ဒါ မရှိသေးပါ။ ဝယ်သူများ ဆိုင် စာမျက်နှာမှ ပို့သော အော်ဒါများ ဒီမှာ ပေါ်လာမည်။ ဆိုင် ဖွင့်ထားပြီး ပစ္စည်း ပြထားမှ အော်ဒါ ရမည်။" actionLabel="ဆိုင် ဆက်တင် စစ်မည်" onAction={onGoSettings} />
      ) : shown.length === 0 ? (
        filter === "NEW" && !filtering
          ? <Empty message="အော်ဒါအသစ် မရှိပါ။" actionLabel="အားလုံး ကြည့်မည်" onAction={() => setFilter("")} />
          : <Empty message="စစ်ထားသည်နှင့် ကိုက်သော အော်ဒါ မရှိပါ" actionLabel="စစ်ထားသည် ဖျက်မည်" onAction={clearFilters} />
      ) : (
        <>
          <p className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">
            {shown.length} ခု ပြနေသည်{filter || filtering ? ` (စုစုပေါင်း ${orders.length} ခုထဲမှ)` : ""}
            {ordersTotal > orders.length && ` · နောက်ဆုံး ${orders.length} ခုသာ ပြထားသည် (စုစုပေါင်း ${ordersTotal} ခု)`}
          </p>
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-night-750 dark:bg-night-850">
            <div className={cn(rowGrid, "hidden border-b border-gray-100 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-500 dark:border-night-750 dark:bg-night-800/60 dark:text-zinc-400 md:grid")}>
              <span>အော်ဒါ</span><span>ဝယ်သူ</span><span>ပစ္စည်း</span><span>အခြေအနေ</span><span className="text-right">စုစုပေါင်း</span><span />
            </div>
            <div className="divide-y divide-gray-100 dark:divide-night-750">
              {paged.rows.map((o) => {
                const expanded = open === o.id;
                const itemCount = o.lines.reduce((n, l) => n + l.quantity, 0);
                const summary = o.lines.map((l) => `${l.name} ×${l.quantity}`).join("၊ ");
                return (
                  <article key={o.id} className={cn(o.status === "NEW" && "bg-amber-50/50 dark:bg-amber-500/5")}>
                    <div className={cn(rowGrid, "px-2.5 pt-2")}>
                      <div className="min-w-0">
                        <div className="truncate font-mono text-sm font-semibold">{o.orderNo}</div>
                        <div className="truncate text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(o.createdAt)}</div>
                      </div>
                      <div className="hidden min-w-0 md:block">
                        <div className="truncate text-sm font-medium">{o.customerName}</div>
                        <a href={`tel:${o.customerPhone.replace(/[^\d+]/g, "")}`} className="block truncate text-xs tabular-nums text-brand-600 dark:text-brand-300">{o.customerPhone}</a>
                      </div>
                      <div className="hidden min-w-0 md:block">
                        <div className="truncate text-sm" title={summary}>{summary}</div>
                        <div className="truncate text-xs text-gray-500 dark:text-zinc-400">{itemCount} ခု{o.address ? ` · ${o.address}` : ""}</div>
                      </div>
                      <div className="hidden md:block">
                        <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-tight [word-break:keep-all]", STATUS[o.status].tone)}>{STATUS[o.status].label}</span>
                      </div>
                      <div className="text-right">
                        <div className="whitespace-nowrap text-sm font-bold tabular-nums text-brand-700 dark:text-brand-300">{fmtMoney(o.total, cur)}</div>
                        <span className={cn("mt-0.5 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-tight [word-break:keep-all] md:hidden", STATUS[o.status].tone)}>{STATUS[o.status].label}</span>
                      </div>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={`${o.orderNo} အသေးစိတ် ${expanded ? "ပိတ်ရန်" : "ကြည့်ရန်"}`}
                        onClick={() => setOpen(expanded ? null : o.id)}
                        className="flex min-h-9 min-w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-night-800"
                      >
                        <ChevronDown size={18} className={cn("transition-transform", expanded && "rotate-180")} />
                      </button>
                    </div>
                    <div className="space-y-0.5 px-2.5 pb-2 md:hidden">
                      <div className="flex min-w-0 items-center gap-2 text-sm">
                        <span className="min-w-0 truncate font-medium">{o.customerName}</span>
                        <a href={`tel:${o.customerPhone.replace(/[^\d+]/g, "")}`} className="flex min-h-9 shrink-0 items-center gap-1 tabular-nums text-brand-600 dark:text-brand-300"><Phone size={14} />{o.customerPhone}</a>
                      </div>
                      <div className="truncate text-xs text-gray-500 dark:text-zinc-400">{summary} · {itemCount} ခု</div>
                    </div>
                    {expanded && (
                      <div className="space-y-2 px-2.5 pb-2.5">
                        {o.address && <div className="flex items-start gap-1.5 text-sm text-gray-600 dark:text-zinc-300"><MapPin size={14} className="mt-0.5 shrink-0" /><span className="[overflow-wrap:anywhere]">{o.address}</span></div>}
                        {o.note && <div className="rounded-md bg-gray-50 px-2 py-1 text-xs text-gray-600 dark:bg-night-800 dark:text-zinc-300">{o.note}</div>}
                        <div className="divide-y divide-gray-100 rounded-lg border border-gray-100 text-sm dark:divide-night-750 dark:border-night-750">
                          {o.lines.map((l) => (
                            <div key={l.id} className="flex items-center gap-2 px-2.5 py-1.5">
                              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{l.name}</span>
                              <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtMoney(l.unitPrice)} × {l.quantity}</span>
                              <b className="shrink-0 text-right tabular-nums">{fmtMoney(BigInt(l.unitPrice) * BigInt(l.quantity))}</b>
                            </div>
                          ))}
                          <div className="flex justify-between px-2.5 py-1.5 font-semibold"><span>စုစုပေါင်း</span><span className="tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(o.total, cur)}</span></div>
                        </div>
                        {o.status === "COMPLETED" && o.saleId && <p className="text-xs text-gray-500 dark:text-zinc-400">POS အရောင်းနှင့် ချိတ်ထားပြီး ဖြစ်သည်။</p>}
                      </div>
                    )}
                    {canAct && (o.status === "NEW" || o.status === "CONFIRMED") && (
                      <div className="flex flex-wrap gap-2 px-2.5 pb-2.5">
                        <Button size="sm" className="min-h-9 flex-1 sm:flex-none" onClick={() => ringUp(o)}><ShoppingCart size={14} className="mr-1 inline" />POS တွင် ရောင်းမည်</Button>
                        {o.status === "NEW" && <Button size="sm" variant="secondary" className="min-h-9" disabled={busy === o.id} onClick={() => setStatus(o, "CONFIRMED")}><Check size={14} className="mr-1 inline" />အတည်ပြုမည်</Button>}
                        <Button size="sm" variant="ghost" className="min-h-9 text-red-600 dark:text-red-400" disabled={busy === o.id} onClick={() => window.confirm(`${o.orderNo} ကို ပယ်ဖျက်မလား?`) && setStatus(o, "CANCELLED")}><X size={14} className="mr-1 inline" />ပယ်ဖျက်မည်</Button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
          <Pager paged={paged} />
        </>
      )}
    </div>
  );
}

/* ---------------- ပစ္စည်းများ ---------------- */

type ProductFilter = "all" | "visible" | "hidden" | "out";
type ProductSort = "shown" | "name" | "priceAsc" | "priceDesc" | "stockAsc" | "stockDesc";

const isOut = (i: Product) => i.stock < UNLIMITED_STOCK && i.stock <= 0;
const priceVal = (i: Product) => { try { return BigInt(i.price); } catch { return BigInt(0); } };

function stockText(i: Product) {
  if (i.stock >= UNLIMITED_STOCK) return "အကန့်အသတ်မရှိ";
  if (i.stock <= 0) return "လက်ကျန်ကုန်";
  return `လက်ကျန် ${i.stock}`;
}

function ProductsTab({ onCounts }: { onCounts: (visible: number, total: number) => void }) {
  const [items, setItems] = useState<Product[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [filter, setFilter] = useState<ProductFilter>("all");
  const [noPhoto, setNoPhoto] = useState(false);
  const [sort, setSort] = useState<ProductSort>("shown");
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [toggling, setToggling] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const { push } = useToast();
  const { hasPerm } = useAuth();
  const canEdit = hasPerm("item.manage");
  const pageSize = usePageSize();
  const cur = useCurrency();

  const load = useCallback(() => {
    api<{ items: Product[] }>("/api/v1/online-shop/products")
      .then((d) => {
        setItems(d.items);
        const ids = new Set(d.items.map((i) => i.id));
        setSelected((sel) => new Set([...sel].filter((id) => ids.has(id))));
      })
      .catch((e) => push(e instanceof Error ? e.message : "ဖတ်၍ မရပါ", "error"))
      .finally(() => setLoading(false));
  }, [push]);
  useEffect(load, [load]);

  const counts = useMemo(() => {
    const list = items ?? [];
    return {
      total: list.length,
      visible: list.filter((i) => i.onlineVisible).length,
      hidden: list.filter((i) => !i.onlineVisible).length,
      out: list.filter(isOut).length,
      noPhoto: list.filter((i) => i.onlineVisible && i.images.length === 0).length,
    };
  }, [items]);
  useEffect(() => { if (items) onCounts(counts.visible, counts.total); }, [items, counts, onCounts]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of items ?? []) map.set(i.category, (map.get(i.category) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : a[0].localeCompare(b[0])));
  }, [items]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (items ?? []).filter((i) =>
      (filter === "all" || (filter === "visible" && i.onlineVisible) || (filter === "hidden" && !i.onlineVisible) || (filter === "out" && isOut(i)))
      && (!noPhoto || (i.onlineVisible && i.images.length === 0))
      && (!category || (category === "__none" ? i.category === "" : i.category === category))
      && (!needle || matchesWords(needle, i.name, i.sku, i.category)));
    const byName = (a: Product, b: Product) => a.name.localeCompare(b.name);
    const stock = (i: Product) => (i.stock >= UNLIMITED_STOCK ? Number.MAX_SAFE_INTEGER : i.stock);
    switch (sort) {
      case "name": return [...list].sort(byName);
      case "priceAsc": return [...list].sort((a, b) => (priceVal(a) < priceVal(b) ? -1 : priceVal(a) > priceVal(b) ? 1 : byName(a, b)));
      case "priceDesc": return [...list].sort((a, b) => (priceVal(b) < priceVal(a) ? -1 : priceVal(b) > priceVal(a) ? 1 : byName(a, b)));
      case "stockAsc": return [...list].sort((a, b) => stock(a) - stock(b) || byName(a, b));
      case "stockDesc": return [...list].sort((a, b) => stock(b) - stock(a) || byName(a, b));
      default: return [...list].sort((a, b) => Number(b.onlineVisible) - Number(a.onlineVisible) || byName(a, b));
    }
  }, [items, q, category, filter, noPhoto, sort]);
  const paged = usePaged(shown, [q, category, filter, noPhoto, sort, pageSize], pageSize);

  const patchLocal = useCallback((id: string, patch: Partial<Product>) => {
    setItems((list) => list?.map((i) => (i.id === id ? { ...i, ...patch } : i)) ?? list);
  }, []);

  async function toggle(item: Product) {
    const next = !item.onlineVisible;
    patchLocal(item.id, { onlineVisible: next });
    setToggling((s) => new Set(s).add(item.id));
    try {
      await api(`/api/v1/online-shop/products/${item.id}`, { method: "PATCH", body: { onlineVisible: next } });
    } catch (e) {
      patchLocal(item.id, { onlineVisible: !next });
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    } finally {
      setToggling((s) => { const n = new Set(s); n.delete(item.id); return n; });
    }
  }

  // Bulk အတွက် သီးသန့် endpoint မရှိ — ရှိပြီးသား တစ်ခုချင်း PATCH ကိုပဲ အသုတ်လိုက် ပို့သည်။
  async function bulkSet(visible: boolean) {
    const targets = (items ?? []).filter((i) => selected.has(i.id) && i.onlineVisible !== visible);
    if (targets.length === 0) {
      push(visible ? "ရွေးထားသည်များ ပြထားပြီးသား ဖြစ်သည်" : "ရွေးထားသည်များ မပြထားပါ");
      return;
    }
    setBulkBusy(true);
    for (const t of targets) patchLocal(t.id, { onlineVisible: visible });
    const failed: string[] = [];
    for (let at = 0; at < targets.length; at += 5) {
      const batch = targets.slice(at, at + 5);
      const results = await Promise.allSettled(batch.map((t) => api(`/api/v1/online-shop/products/${t.id}`, { method: "PATCH", body: { onlineVisible: visible } })));
      results.forEach((r, idx) => { if (r.status === "rejected") failed.push(batch[idx].id); });
    }
    for (const id of failed) patchLocal(id, { onlineVisible: !visible });
    setSelected(new Set(failed));
    setBulkBusy(false);
    const done = targets.length - failed.length;
    if (done > 0) push(visible ? `ပစ္စည်း ${done} ခု ပြထားပြီး` : `ပစ္စည်း ${done} ခု မပြတော့ပါ`);
    if (failed.length > 0) push(`ပစ္စည်း ${failed.length} ခု မအောင်မြင်ပါ — ရွေးထားဆဲ ဖြစ်သည်`, "error");
  }

  const pageIds = paged.rows.map((i) => i.id);
  const pageSelected = pageIds.filter((id) => selected.has(id)).length;
  const allPageSelected = pageIds.length > 0 && pageSelected === pageIds.length;
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = pageSelected > 0 && !allPageSelected;
  }, [pageSelected, allPageSelected]);

  function toggleSelect(id: string, checked: boolean) {
    setSelected((s) => { const n = new Set(s); if (checked) n.add(id); else n.delete(id); return n; });
  }
  function selectPage(checked: boolean) {
    setSelected((s) => { const n = new Set(s); for (const id of pageIds) { if (checked) n.add(id); else n.delete(id); } return n; });
  }
  function selectShown() {
    setSelected(new Set(shown.map((i) => i.id)));
  }

  const filtering = !!q.trim() || !!category || filter !== "all" || noPhoto;
  const clearFilters = () => { setQ(""); setCategory(""); setFilter("all"); setNoPhoto(false); };
  const rowGrid = "grid grid-cols-[36px_48px_minmax(0,1fr)_48px_36px] items-center gap-x-1.5 md:grid-cols-[36px_48px_minmax(0,1fr)_104px_88px_108px_36px] lg:grid-cols-[36px_48px_minmax(0,1fr)_118px_108px_92px_60px_108px_36px]";

  if (!items) return <Spinner />;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="ပစ္စည်း / SKU ရှာရန်" label="ပစ္စည်း ရှာရန်" />
        <RefreshButton busy={loading} onClick={() => { setLoading(true); load(); }} />
      </div>
      <div className="flex gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">အမျိုးအစား စစ်ရန်</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={selectField}>
            <option value="">အမျိုးအစား အားလုံး ({counts.total})</option>
            {categories.map(([name, n]) => (
              <option key={name || "__none"} value={name || "__none"}>{name || "အမျိုးအစား မရှိ"} ({n})</option>
            ))}
          </select>
        </label>
        <label className="min-w-0 flex-1">
          <span className="sr-only">စီရန်</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as ProductSort)} className={selectField}>
            <option value="shown">စီရန် — ပြထားသည် အရင်</option>
            <option value="name">စီရန် — အမည်</option>
            <option value="priceAsc">စီရန် — ဈေး နည်းရာမှ</option>
            <option value="priceDesc">စီရန် — ဈေး များရာမှ</option>
            <option value="stockAsc">စီရန် — လက်ကျန် နည်းရာမှ</option>
            <option value="stockDesc">စီရန် — လက်ကျန် များရာမှ</option>
          </select>
        </label>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <FilterChip active={filter === "all"} label="အားလုံး" count={counts.total} onClick={() => setFilter("all")} />
        <FilterChip active={filter === "visible"} label="ပြထားသည်" count={counts.visible} onClick={() => setFilter("visible")} />
        <FilterChip active={filter === "hidden"} label="မပြရသေး" count={counts.hidden} onClick={() => setFilter("hidden")} />
        <FilterChip active={filter === "out"} label="လက်ကျန်ကုန်" count={counts.out} onClick={() => setFilter("out")} />
        {counts.noPhoto > 0 && <FilterChip active={noPhoto} label="ပြထားပြီး ဓာတ်ပုံမရှိ" count={counts.noPhoto} onClick={() => setNoPhoto((v) => !v)} />}
      </div>
      <p className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">
        {shown.length} ခု ပြနေသည် · Online ပြထားသည် {counts.visible} / {counts.total} ခု
        {counts.noPhoto > 0 && !noPhoto && <span className="text-amber-700 dark:text-amber-400"> · ဓာတ်ပုံ မရှိသော ပြထားပစ္စည်း {counts.noPhoto} ခု</span>}
        {filtering && <button type="button" onClick={clearFilters} className="ml-2 min-h-9 font-medium text-brand-600 dark:text-brand-300">စစ်ထားသည် ဖျက်မည်</button>}
      </p>

      {items.length === 0 ? (
        <Empty message="ပစ္စည်း မရှိသေးပါ။ ပစ္စည်းများ စာမျက်နှာတွင် အရင် ထည့်ပါ။" />
      ) : shown.length === 0 ? (
        filter === "visible" && counts.visible === 0 && !q.trim() && !category
          ? <Empty message="Online တွင် ပြထားသော ပစ္စည်း မရှိသေးပါ။ အားလုံး ပြပြီး ဖွင့်လိုသော ပစ္စည်းကို ဖွင့်ပါ။" actionLabel="အားလုံး ပြမည်" onAction={clearFilters} />
          : <Empty message="စစ်ထားသည်နှင့် ကိုက်သော ပစ္စည်း မရှိပါ" actionLabel="စစ်ထားသည် ဖျက်မည်" onAction={clearFilters} />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-night-750 dark:bg-night-850">
            <div className={cn(rowGrid, "border-b border-gray-100 bg-gray-50 px-1.5 py-1 text-xs font-medium text-gray-500 dark:border-night-750 dark:bg-night-800/60 dark:text-zinc-400 sm:px-2.5")}>
              <label className="flex min-h-9 cursor-pointer items-center justify-center" title="ဒီစာမျက်နှာရှိ ပစ္စည်းအားလုံး ရွေးရန်">
                <input ref={selectAllRef} type="checkbox" aria-label="ဒီစာမျက်နှာရှိ ပစ္စည်းအားလုံး ရွေးရန်" className="size-5 cursor-pointer accent-brand-600 disabled:cursor-not-allowed disabled:opacity-40" checked={allPageSelected} disabled={!canEdit} onChange={(e) => selectPage(e.target.checked)} />
              </label>
              <span><span className="hidden md:inline">ဓာတ်ပုံ</span></span>
              <span>ပစ္စည်း</span>
              <span className="hidden lg:block">အမျိုးအစား</span>
              <span className="hidden text-right md:block">ဈေး</span>
              <span className="hidden text-right md:block">လက်ကျန်</span>
              <span className="hidden text-right lg:block">ဓာတ်ပုံ</span>
              <span className="truncate text-right md:text-left"><span className="md:hidden">Online</span><span className="hidden md:inline">Online ပြရန်</span></span>
              <span />
            </div>
            <div className="divide-y divide-gray-100 dark:divide-night-750">
              {paged.rows.map((item) => {
                const expanded = open === item.id;
                const out = isOut(item);
                return (
                  <div key={item.id} className={cn(selected.has(item.id) && "bg-brand-50/70 dark:bg-brand-500/10")}>
                    <div className={cn(rowGrid, "px-1.5 py-1.5 sm:px-2.5")}>
                      <label className="flex min-h-11 cursor-pointer items-center justify-center">
                        <input type="checkbox" aria-label={`${item.name} ရွေးရန်`} className="size-5 cursor-pointer accent-brand-600 disabled:cursor-not-allowed disabled:opacity-40" checked={selected.has(item.id)} disabled={!canEdit} onChange={(e) => toggleSelect(item.id, e.target.checked)} />
                      </label>
                      <button type="button" onClick={() => setOpen(expanded ? null : item.id)} className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100 dark:bg-night-800" aria-label={`${item.name} ဓာတ်ပုံနှင့် အသေးစိတ်`}>
                        {item.images[0]
                          // eslint-disable-next-line @next/next/no-img-element -- served by our own route; nothing for next/image to optimise
                          ? <img src={imageUrl(item.images[0], 200)} alt="" className="h-full w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                          : <ImagePlus size={20} className="text-gray-400" />}
                        {item.images.length > 1 && <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[10px] font-medium leading-tight tabular-nums text-white">{item.images.length}</span>}
                      </button>
                      <button type="button" onClick={() => setOpen(expanded ? null : item.id)} className="min-h-11 min-w-0 text-left" aria-expanded={expanded}>
                        <span className="line-clamp-2 text-sm font-medium leading-snug [overflow-wrap:anywhere]">{item.name}</span>
                        <span className="block truncate text-xs tabular-nums text-gray-500 dark:text-zinc-400">
                          <span className="md:hidden">{fmtMoney(item.price, cur)} · </span>
                          <span className={cn(out && "font-semibold text-red-600 dark:text-red-400", !out && item.stock < UNLIMITED_STOCK && item.stock <= 5 && "font-semibold text-amber-700 dark:text-amber-400")}>{stockText(item)}</span>
                          {item.category && <span className="lg:hidden"> · {item.category}</span>}
                          {item.sku && <span className="hidden sm:inline"> · {item.sku}</span>}
                          <span className="lg:hidden"> · ဓာတ်ပုံ {item.images.length} ပုံ</span>
                        </span>
                      </button>
                      <span className="hidden min-w-0 truncate text-xs text-gray-600 dark:text-zinc-300 lg:block">{item.category || "—"}</span>
                      <span className="hidden whitespace-nowrap text-right text-sm font-semibold tabular-nums md:block">{fmtMoney(item.price, cur)}</span>
                      <span className={cn("hidden whitespace-nowrap text-right text-sm tabular-nums md:block", out ? "font-semibold text-red-600 dark:text-red-400" : item.stock < UNLIMITED_STOCK && item.stock <= 5 ? "font-semibold text-amber-700 dark:text-amber-400" : "text-gray-600 dark:text-zinc-300")}>
                        {item.stock >= UNLIMITED_STOCK ? "အကန့်အသတ်မရှိ" : out ? "ကုန်ပြီ" : item.stock}
                      </span>
                      <span className={cn("hidden whitespace-nowrap text-right text-xs tabular-nums lg:block", item.images.length === 0 && item.onlineVisible ? "font-semibold text-amber-700 dark:text-amber-400" : "text-gray-500 dark:text-zinc-400")}>{item.images.length} ပုံ</span>
                      <label className={cn("flex min-h-11 shrink-0 items-center justify-end gap-2 px-0.5 text-xs font-medium text-gray-600 dark:text-zinc-300 md:justify-start", canEdit ? "cursor-pointer" : "cursor-not-allowed opacity-60")} title={item.onlineVisible ? "Online တွင် ပြထားသည်" : "Online တွင် မပြပါ"}>
                        <span className="hidden md:inline">{item.onlineVisible ? "ပြထားသည်" : "မပြပါ"}</span>
                        <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition", item.onlineVisible ? "bg-brand-600" : "bg-gray-300 dark:bg-night-700")}>
                          <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition", item.onlineVisible ? "left-5" : "left-0.5")} />
                        </span>
                        <input type="checkbox" className="sr-only" aria-label={`${item.name} ကို Online တွင် ပြရန်`} checked={item.onlineVisible} disabled={!canEdit || bulkBusy || toggling.has(item.id)} onChange={() => toggle(item)} />
                      </label>
                      <button type="button" aria-expanded={expanded} aria-label={`${item.name} အသေးစိတ် ${expanded ? "ပိတ်ရန်" : "ကြည့်ရန်"}`} onClick={() => setOpen(expanded ? null : item.id)} className="flex min-h-9 min-w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-night-800">
                        <ChevronDown size={18} className={cn("transition-transform", expanded && "rotate-180")} />
                      </button>
                    </div>
                    {expanded && (
                      <div className="px-2.5 pb-2.5 sm:px-3">
                        <ProductEditor item={item} canEdit={canEdit} onChange={(patch) => patchLocal(item.id, patch)} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <Pager paged={paged} />
        </>
      )}

      {canEdit && selected.size > 0 && (
        <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-brand-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur dark:border-brand-500/30 dark:bg-night-850/95 lg:bottom-4">
          <span className="whitespace-nowrap text-sm font-semibold tabular-nums">ရွေးထားသည် {selected.size} ခု</span>
          {selected.size < shown.length && (
            <button type="button" onClick={selectShown} className="min-h-9 whitespace-nowrap rounded-full px-2 text-[13px] font-medium text-brand-600 dark:text-brand-300">စစ်ထားအားလုံး ({shown.length}) ရွေးမည်</button>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <Button size="sm" className="min-h-9" disabled={bulkBusy} onClick={() => bulkSet(true)}><Eye size={14} className="mr-1 inline" />{bulkBusy ? "လုပ်နေသည်…" : "ပြမည်"}</Button>
            <Button size="sm" variant="secondary" className="min-h-9" disabled={bulkBusy} onClick={() => bulkSet(false)}><EyeOff size={14} className="mr-1 inline" />မပြပါ</Button>
            <button type="button" aria-label="ရွေးထားသည် ဖျက်မည်" title="ရွေးထားသည် ဖျက်မည်" disabled={bulkBusy} onClick={() => setSelected(new Set())} className="flex min-h-9 min-w-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-night-800"><X size={17} /></button>
          </div>
        </div>
      )}
    </div>
  );
}

function ProductEditor({ item, canEdit, onChange }: { item: Product; canEdit: boolean; onChange: (patch: Partial<Product>) => void }) {
  const [uploading, setUploading] = useState(false);
  const [description, setDescription] = useState(item.description);
  const [preview, setPreview] = useState(0);
  const [imageLink, setImageLink] = useState("");
  const [lightbox, setLightbox] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { push } = useToast();
  const { phoneShop } = useAuth();

  const previewImg = item.images[Math.min(preview, Math.max(0, item.images.length - 1))];
  const previewId = previewImg?.id;

  // ဓာတ်ပုံ တင်ရန်: POST /api/v1/online-shop/products/{id} { dataUrl } (ရှိပြီးသား endpoint)။
  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = 4 - item.images.length;
    if (room <= 0) { push("ဓာတ်ပုံ ၄ ပုံ ပြည့်နေပြီ", "error"); return; }
    setUploading(true);
    let images = item.images;
    try {
      for (const file of [...files].slice(0, room)) {
        const dataUrl = await resizeImage(file);
        const created = await api<ItemImageRef>(`/api/v1/online-shop/products/${item.id}`, { method: "POST", body: { dataUrl } });
        images = [...images, created];
        onChange({ images });
      }
      push("ဓာတ်ပုံ တင်ပြီး");
    } catch (e) {
      push(e instanceof Error ? e.message : "ဓာတ်ပုံ တင်၍ မရပါ", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function addImageLink() {
    const link = imageLink.trim();
    if (!link) return;
    if (item.images.length >= 4) { push("ဓာတ်ပုံ ၄ ပုံ ပြည့်နေပြီ", "error"); return; }
    setUploading(true);
    try {
      const created = await api<ItemImageRef>(`/api/v1/online-shop/products/${item.id}`, { method: "POST", body: { imageUrl: link } });
      onChange({ images: [...item.images, created] });
      setImageLink("");
      push("ပုံ link ထည့်ပြီး");
    } catch (e) {
      push(e instanceof Error ? e.message : "ပုံ link ထည့်၍ မရပါ", "error");
    } finally { setUploading(false); }
  }

  async function remove(id: string) {
    if (!window.confirm("ဒီဓာတ်ပုံကို ဖျက်မလား?")) return;
    try {
      await api(`/api/v1/online-shop/images/${id}`, { method: "DELETE" });
      onChange({ images: item.images.filter((x) => x.id !== id) });
      setPreview(0);
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    }
  }

  async function makeFirst(id: string) {
    try {
      await api(`/api/v1/online-shop/images/${id}`, { method: "PATCH", body: { first: true } });
      onChange({ images: [...item.images.filter((x) => x.id === id), ...item.images.filter((x) => x.id !== id)] });
      setPreview(0);
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    }
  }

  async function saveDescription() {
    if (description === item.description) return;
    try {
      await api(`/api/v1/online-shop/products/${item.id}`, { method: "PATCH", body: { description } });
      onChange({ description });
      push("သိမ်းပြီး");
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    }
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-gray-100 bg-gray-50/60 p-2.5 dark:border-night-750 dark:bg-night-800/40">
      {previewImg ? (
        <button type="button" onClick={() => setLightbox(true)} className="relative block w-full overflow-hidden rounded-lg bg-gray-100 dark:bg-night-800" aria-label="ဓာတ်ပုံ အကြီး ကြည့်ရန်">
          {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route */}
          <img src={imageUrl(previewImg, 800)} alt="" referrerPolicy="no-referrer" className="aspect-[16/10] w-full object-contain sm:aspect-[21/9]" />
          {preview === 0 && <span className="absolute left-2 top-2 whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium leading-tight text-white">ပင်မပုံ</span>}
          <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium leading-tight tabular-nums text-white">{preview + 1} / {item.images.length}</span>
        </button>
      ) : (
        <div className="flex aspect-[16/7] w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 text-sm text-gray-500 dark:border-night-750 dark:text-zinc-400">
          <ImagePlus size={24} />
          ဓာတ်ပုံ မရှိသေးပါ
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {item.images.map((im, i) => (
          <div key={im.id} className={cn("relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-gray-100 ring-2 dark:bg-night-800", im.id === previewId ? "ring-brand-500" : "ring-transparent")}>
            <button type="button" onClick={() => setPreview(i)} className="block h-full w-full" aria-label={`ဓာတ်ပုံ ${i + 1} ကြည့်ရန်`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route */}
              <img src={imageUrl(im, 200)} alt="" className="h-full w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
            </button>
            {i === 0 && <span className="absolute left-0.5 top-0.5 whitespace-nowrap rounded bg-black/60 px-1 py-px text-[9px] font-medium leading-tight text-white">ပင်မ</span>}
          </div>
        ))}
        {canEdit && item.images.length < 4 && (
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-gray-300 px-1 text-center text-[11px] leading-tight text-gray-500 hover:border-brand-400 hover:text-brand-600 dark:border-night-750 dark:text-zinc-400 dark:hover:text-brand-300"
          >
            {uploading ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-brand-600 dark:border-night-700 dark:border-t-brand-400" /> : <Camera size={20} />}
            {uploading ? "တင်နေသည်…" : "ဓာတ်ပုံ ထည့်မည်"}
          </button>
        )}
      </div>
      {canEdit && previewId && (
        <div className="flex flex-wrap gap-2">
          {preview > 0 && (
            <Button size="sm" variant="secondary" className="min-h-9" onClick={() => makeFirst(previewId)}><Star size={14} className="mr-1 inline" />ပင်မပုံ လုပ်မည်</Button>
          )}
          <Button size="sm" variant="ghost" className="min-h-9 text-red-600 dark:text-red-400" onClick={() => remove(previewId)}><Trash2 size={14} className="mr-1 inline" />ဒီပုံ ဖျက်မည်</Button>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
      {canEdit && item.images.length < 4 && (
        <div className="flex gap-2">
          <Input value={imageLink} onChange={(e) => setImageLink(e.target.value)} placeholder="Google Drive / ပုံ link ထည့်ပါ" className="min-w-0 flex-1" />
          <Button size="sm" variant="secondary" className="min-h-9 shrink-0" disabled={uploading || !imageLink.trim()} onClick={addImageLink}>Link ထည့်မည်</Button>
        </div>
      )}
      <p className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">ဓာတ်ပုံ {item.images.length} / ၄ ပုံ။ ပထမပုံက ဆိုင် စာမျက်နှာတွင် ပင်မပုံ ဖြစ်သည်။ Link ပုံက database ထဲ မသိမ်းဘဲ link ပဲ သိမ်းသည် (Drive ကို anyone with the link ဖွင့်ထားပါ)။</p>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-zinc-300">အသေးစိတ် (ဝယ်သူ မြင်ရမည်)</span>
        <textarea
          value={description}
          disabled={!canEdit}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={saveDescription}
          rows={3}
          maxLength={1000}
          placeholder={phoneShop ? "ဥပမာ — 8GB / 256GB၊ အာမခံ ၁ နှစ်၊ ဘူးနှင့် အားသွင်းကြိုး ပါဝင်သည်" : "ဥပမာ — 500g ထုပ်၊ သက်တမ်းကုန်ရက် ဘူးပေါ်တွင် ပါသည်"}
          className={field}
        />
        <span className="mt-1 block text-xs text-gray-500 dark:text-zinc-400">ရေးပြီး အပြင် နှိပ်လျှင် အလိုအလျောက် သိမ်းမည်။</span>
      </label>
      {lightbox && previewId && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 p-3" role="dialog" aria-label="ဓာတ်ပုံ အကြီး" onClick={() => setLightbox(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route */}
          <img src={previewImg ? imageUrl(previewImg) : ""} alt="" referrerPolicy="no-referrer" className="max-h-[86vh] max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
          <button type="button" aria-label="ပိတ်ရန်" onClick={() => setLightbox(false)} className="absolute right-3 top-3 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/15 text-white"><X size={20} /></button>
          {item.images.length > 1 && (
            <>
              <button type="button" aria-label="ရှေ့ပုံ" onClick={(e) => { e.stopPropagation(); setPreview((p) => (p - 1 + item.images.length) % item.images.length); }} className="absolute left-2 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white"><ChevronLeft size={22} /></button>
              <button type="button" aria-label="နောက်ပုံ" onClick={(e) => { e.stopPropagation(); setPreview((p) => (p + 1) % item.images.length); }} className="absolute right-2 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white"><ChevronRight size={22} /></button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- ဆိုင် ဆက်တင် ---------------- */

/** ဆိုင် စာမျက်နှာ ထိပ်ရှိ ဓာတ်ပုံ။ ရွေးလိုက်သည်နှင့် သူ့အလိုလို သိမ်းသည်။ */
function CoverPhoto({ cover, canEdit, onChange }: { cover: string; canEdit: boolean; onChange: (cover: string) => void }) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { push } = useToast();

  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await resizeImage(file, 1600);
      const saved = await api<{ cover: string }>("/api/v1/online-shop/cover", { method: "PUT", body: { dataUrl } });
      onChange(saved.cover);
      push("Cover ဓာတ်ပုံ သိမ်းပြီး");
    } catch (e) {
      push(e instanceof Error ? e.message : "ဓာတ်ပုံ တင်၍ မရပါ", "error");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api("/api/v1/online-shop/cover", { method: "DELETE" });
      onChange("");
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-gray-700 dark:text-zinc-300">Cover ဓာတ်ပုံ</div>
      {cover
        // eslint-disable-next-line @next/next/no-img-element -- served by our own route
        ? <img src={cover} alt="" className="aspect-[2/1] w-full rounded-lg object-cover ring-1 ring-gray-200 dark:ring-night-750" />
        : <div className="flex aspect-[3/1] w-full items-center justify-center rounded-lg border-2 border-dashed border-gray-300 text-sm text-gray-400 dark:border-night-750">Cover ဓာတ်ပုံ မရှိသေးပါ</div>}
      {canEdit && (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}><ImagePlus size={14} className="mr-1 inline" />{busy ? "တင်နေသည်…" : cover ? "ဓာတ်ပုံ ပြောင်းမည်" : "ဓာတ်ပုံ ထည့်မည်"}</Button>
          {cover && <Button size="sm" variant="secondary" disabled={busy} onClick={remove}><Trash2 size={14} className="mr-1 inline" />ဖျက်မည်</Button>}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
      <p className="text-xs text-gray-500 dark:text-zinc-400">ဆိုင် မျက်နှာစာ သို့မဟုတ် အကောင်းဆုံး ပစ္စည်းများ ဓာတ်ပုံ — ဆိုင် စာမျက်နှာ ထိပ်တွင် ပြမည်။ ရွေးလိုက်သည်နှင့် သိမ်းပြီးသား ဖြစ်သည်။</p>
    </div>
  );
}

const SLUG_OK = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;
const WIZARD = ["ဆိုင် အချက်အလက်", "ပစ္စည်း ပြရန်", "ပို့ဆောင်မှုနှင့် ငွေချေ", "ဆိုင် ဖွင့်ရန်"] as const;

function SettingsTab({ cfg, setCfg, saved, setSaved, dirty, onGoProducts }: {
  cfg: ShopSettings;
  setCfg: (c: ShopSettings) => void;
  saved: ShopSettings;
  setSaved: (c: ShopSettings) => void;
  dirty: boolean;
  onGoProducts: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [visibleCount, setVisibleCount] = useState<number | null>(null);
  const [error, setError] = useState("");
  const { push } = useToast();
  const { hasPerm } = useAuth();
  const canEdit = hasPerm("item.manage");

  const loadVisible = useCallback(() => {
    api<{ items: Product[] }>("/api/v1/online-shop/products")
      .then((d) => setVisibleCount(d.items.filter((i) => i.onlineVisible).length))
      .catch(() => setVisibleCount(null));
  }, []);
  useEffect(loadVisible, [loadVisible]);

  const link = shopLink(cfg.slug);
  const slugValid = SLUG_OK.test(cfg.slug);
  const slugError = !cfg.slug ? "ဆိုင် လိပ်စာ ဖြည့်ပါ။ ဥပမာ — mahar-shwe-mobile" : !slugValid ? "အင်္ဂလိပ် စာလုံးအသေး၊ ဂဏန်းနှင့် - သာ သုံးပါ။ ၃–၄၀ လုံး ဖြစ်ရမည်။" : "";

  // Progress reflects saved backend state only, never the draft.
  const done = [
    !!saved.slug,
    (visibleCount ?? 0) > 0,
    !!(saved.delivery.trim() && saved.payment.trim()),
    saved.enabled && !!saved.slug,
  ];
  const doneCount = done.filter(Boolean).length;

  async function save(next?: Partial<ShopSettings>): Promise<boolean> {
    if (!slugValid) { setError(slugError); setStep(0); return false; }
    setBusy(true); setError("");
    const draft = { ...cfg, ...next };
    try {
      const result = await api<Partial<ShopSettings>>("/api/v1/online-shop/settings", { method: "PUT", body: editable(draft) });
      const merged = { ...draft, ...result };
      setCfg(merged); setSaved(merged);
      push(merged.enabled ? "သိမ်းပြီး။ ဆိုင် ဖွင့်ထားသည်။" : "သိမ်းပြီး။");
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "မအောင်မြင်ပါ";
      setError(msg); push(msg, "error");
      return false;
    } finally { setBusy(false); }
  }

  async function nextStep() {
    if (step === 1) { loadVisible(); setStep(2); return; }
    if (await save()) setStep(Math.min(3, step + 1));
  }

  const pill = (active: boolean, isDone: boolean) => cn(
    "flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium",
    active ? "border-brand-600 bg-brand-600 text-white" : isDone ? "border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300" : "border-[#DCE3D8] bg-white text-gray-600 dark:border-night-750 dark:bg-night-850 dark:text-zinc-300",
  );

  return (
    <>
      {canEdit && (
        <PageActions>
          <Button disabled={busy || !slugValid} onClick={() => save()}>{busy ? "သိမ်းနေသည်…" : dirty ? "သိမ်းမည်" : "သိမ်းပြီး"}</Button>
        </PageActions>
      )}
      <div className="space-y-2.5 rounded-[20px] border border-[#DCE3D8] bg-[#F4F6F0] p-2.5 dark:border-night-750 dark:bg-night-900 sm:p-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="text-sm font-bold">ဆိုင် စတင်ရန် အဆင့် {step + 1} / ၄</div>
          <span className="whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-xs font-medium tabular-nums dark:bg-night-850">ပြီးပြီး {doneCount} / ၄</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-[#DCE3D8] dark:bg-night-800" role="progressbar" aria-valuenow={doneCount} aria-valuemin={0} aria-valuemax={4}>
          <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${doneCount * 25}%` }} />
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="ဆိုင် စတင်ရန် အဆင့်များ">
          {WIZARD.map((label, i) => (
            <button key={label} type="button" role="tab" aria-selected={step === i} onClick={() => setStep(i)} className={pill(step === i, done[i])}>
              {done[i] && step !== i ? <Check size={14} /> : <span className="tabular-nums">{i + 1}</span>}{label}
            </button>
          ))}
        </div>

        <Card className="space-y-3 rounded-[20px] border-[#DCE3D8] shadow-none dark:border-night-750">
          {error && <div role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</div>}

          {step === 0 && (
            <>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-zinc-300">ဆိုင် လိပ်စာ (link)</span>
                <div className={cn("flex items-center overflow-hidden rounded-full border bg-white dark:bg-night-850", slugError && cfg.slug ? "border-red-400" : "border-[#DCE3D8] dark:border-night-750")}>
                  <span className="flex min-h-11 shrink-0 items-center whitespace-nowrap bg-[#F4F6F0] px-3 text-xs text-gray-500 dark:bg-night-800 dark:text-zinc-400">…/shop/</span>
                  <input value={cfg.slug} disabled={!canEdit} onChange={(e) => { setCfg({ ...cfg, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }); setError(""); }} placeholder="mahar-shwe-mobile" className="min-h-11 min-w-0 flex-1 bg-transparent px-2 text-base outline-none dark:text-zinc-100 sm:text-sm" />
                </div>
                {slugError
                  ? <span className="mt-1 block text-xs font-medium text-amber-700 dark:text-amber-400">{slugError}</span>
                  : <span className="mt-1 block truncate font-mono text-xs text-brand-700 dark:text-brand-300">{link}</span>}
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-zinc-300">ဆိုင်အကြောင်း တစ်ကြောင်း</span>
                <textarea value={cfg.intro} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, intro: e.target.value })} rows={2} maxLength={300} placeholder="ဖုန်းအသစ်/အဟောင်း၊ Accessories အစုံ ရနိုင်ပါသည်" className={field} />
              </label>
              <Input label="ဝယ်သူ ဆက်သွယ်ရန် ဖုန်း" value={cfg.phone} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, phone: e.target.value })} placeholder={cfg.shopPhone || "09…"} inputMode="tel" />
              <CoverPhoto cover={cfg.cover} canEdit={canEdit} onChange={(cover) => { setCfg({ ...cfg, cover }); setSaved({ ...saved, cover }); }} />
            </>
          )}

          {step === 1 && (
            <div className="space-y-2.5">
              <p className="text-sm text-gray-600 dark:text-zinc-300">ဝယ်သူ မြင်ပြီး မှာနိုင်သော ပစ္စည်းများကို ဖွင့်ပါ။ အနည်းဆုံး ၁ ခု ပြထားမှ ဆိုင် အလုပ်လုပ်မည်။</p>
              <div className="rounded-2xl bg-[#F4F6F0] px-3 py-2.5 text-sm dark:bg-night-800/60">
                ပြထားသော ပစ္စည်း — <b className="tabular-nums">{visibleCount === null ? "စစ်၍ မရပါ" : `${visibleCount} ခု`}</b>
                {visibleCount === 0 && <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">ပြထားသော ပစ္စည်း မရှိသေးပါ။ ပစ္စည်းများ tab တွင် ဖွင့်ပါ။</span>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={onGoProducts}>ပစ္စည်းများ သို့ သွားမည်</Button>
                <Button size="sm" variant="secondary" onClick={loadVisible}>အရေအတွက် ပြန်စစ်မည်</Button>
              </div>
            </div>
          )}

          {step === 2 && (
            <>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-zinc-300">ပို့ဆောင်မှု</span>
                <textarea value={cfg.delivery} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, delivery: e.target.value })} rows={2} maxLength={300} placeholder="ဥပမာ — မြို့တွင်း ပို့ခ ၂,၀၀၀ ကျပ်၊ ၁–၂ ရက် အတွင်း ရောက်မည်" className={field} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-gray-700 dark:text-zinc-300">ငွေပေးချေမှု</span>
                <textarea value={cfg.payment} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, payment: e.target.value })} rows={2} maxLength={300} placeholder="ဥပမာ — KPay / WavePay လက်ခံသည်၊ အိမ်ရောက်မှ ငွေချေ ရသည်" className={field} />
              </label>
              <div>
                <Input label="Google Maps link" value={cfg.mapUrl} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, mapUrl: e.target.value })} placeholder="https://maps.app.goo.gl/…" inputMode="url" />
                <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">{cfg.hasLocation ? "အလွတ်ထားလျှင် သိမ်းထားသော တည်နေရာကို သုံးမည်။" : cfg.hasAddress ? "အလွတ်ထားလျှင် ဆိုင် လိပ်စာကို ရှာမည်။" : "Google Maps → Share မှ link ကို ကူးထည့်ပါ။"}</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {LINK_FIELDS.map(([kind, label, placeholder]) => (
                  <Input key={kind} label={label} value={cfg.links[kind]} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, links: { ...cfg.links, [kind]: e.target.value } })} placeholder={placeholder} />
                ))}
              </div>
              <Input label="Game Top-up link" value={cfg.gameTopupUrl} disabled={!canEdit} onChange={(e) => setCfg({ ...cfg, gameTopupUrl: e.target.value })} placeholder="https://maharpos.shop/digital/game/?shop=…" inputMode="url" />
            </>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <ol className="space-y-1.5 text-sm">
                {WIZARD.slice(0, 3).map((label, i) => (
                  <li key={label} className="flex min-h-9 items-center gap-2">
                    {done[i] ? <CheckCircle2 size={18} className="shrink-0 text-brand-600 dark:text-brand-300" /> : <span aria-hidden className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border border-gray-300 text-[11px] dark:border-night-750">{i + 1}</span>}
                    <span className="flex-1">{label}</span>
                    {!done[i] && <button type="button" onClick={() => setStep(i)} className="min-h-9 rounded-full px-2.5 font-medium text-brand-600 dark:text-brand-300">သွားမည်</button>}
                  </li>
                ))}
              </ol>
              <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#F4F6F0] px-3 py-2.5 dark:bg-night-800/60">
                <div className="min-w-0">
                  <div className="font-semibold">ဆိုင် စာမျက်နှာ</div>
                  <p className="text-xs text-gray-500 dark:text-zinc-400">{saved.enabled ? "ဖွင့်ထားသည် — ဝယ်သူများ မြင်ရသည်" : "ပိတ်ထားသည် — ဖွင့်ပြီး သိမ်းမှ ဝယ်သူ မြင်ရမည်"}</p>
                </div>
                <button type="button" role="switch" aria-checked={cfg.enabled} aria-label="ဆိုင် စာမျက်နှာ ဖွင့်/ပိတ်" disabled={!canEdit} onClick={() => setCfg({ ...cfg, enabled: !cfg.enabled })} className="flex min-h-11 shrink-0 items-center gap-2 px-1 text-sm font-medium">
                  <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition", cfg.enabled ? "bg-brand-600" : "bg-gray-300 dark:bg-night-700")}>
                    <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition", cfg.enabled ? "left-5" : "left-0.5")} />
                  </span>
                  {cfg.enabled ? "ဖွင့်ထား" : "ပိတ်ထား"}
                </button>
              </div>
              {saved.slug && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-3 pr-1.5 text-sm dark:bg-brand-500/10">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-brand-700 dark:text-brand-300">{shopLink(saved.slug)}</span>
                  <CopyLinkButton link={shopLink(saved.slug)} compact />
                  <a href={shopLink(saved.slug)} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold text-brand-700 dark:text-brand-300"><ExternalLink size={14} className="mr-1" />ဆိုင် ကြည့်မည်</a>
                </div>
              )}
              {!saved.enabled && <p className="text-xs font-medium text-amber-700 dark:text-amber-400">ဆိုင် ပိတ်ထားစဉ် link ကို ဝယ်သူ မမြင်ရပါ။ အောက်က ခလုတ်က ဖွင့်ပြီး သိမ်းပေးမည်။</p>}
            </div>
          )}

          {canEdit && (
            <div className="sticky bottom-2 flex gap-2 border-t border-[#DCE3D8] bg-white pt-2.5 dark:border-night-750 dark:bg-night-850">
              {step > 0 && <Button variant="secondary" disabled={busy} onClick={() => setStep(step - 1)}>နောက်သို့</Button>}
              {step < 3
                ? <Button className="flex-1" disabled={busy || (step === 0 && !slugValid)} onClick={nextStep}>{busy ? "သိမ်းနေသည်…" : step === 1 ? "နောက်တစ်ဆင့်" : "သိမ်းပြီး နောက်တစ်ဆင့်"}</Button>
                : cfg.enabled
                  ? <Button className="flex-1" disabled={busy || !slugValid} onClick={() => save({ enabled: true })}>{busy ? "သိမ်းနေသည်…" : saved.enabled ? "သိမ်းမည်" : "သိမ်းပြီး ဆိုင် ဖွင့်မည်"}</Button>
                  : <Button className="flex-1" disabled={busy || !slugValid} onClick={() => save()}>{busy ? "သိမ်းနေသည်…" : "ပိတ်ထားပြီး သိမ်းမည်"}</Button>}
            </div>
          )}
          {!canEdit && <p className="text-sm text-gray-500 dark:text-zinc-400">ဆိုင် ဆက်တင် ပြင်ရန် ခွင့်ပြုချက် မရှိပါ။ ဆိုင်ရှင်ကို ပြောပါ။</p>}
        </Card>
      </div>
    </>
  );
}
