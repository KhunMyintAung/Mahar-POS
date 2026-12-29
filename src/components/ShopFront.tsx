"use client";

import { UNLIMITED_STOCK } from "@/lib/unlimitedStock";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Gamepad2, MapPin, Minus, Navigation, Phone, Plus, Search, Loader2, ShieldCheck, ShoppingBag, Trash2, Truck, Wallet, X } from "lucide-react";
import { fmtMoney } from "@/lib/format";
import { cn } from "@/components/ui";
import { groupByModel, priceSpan, variantLabel, type ModelGroup } from "@/lib/variants";
import { PwaInstall } from "@/components/PwaInstall";
import { imageThumbUrl, type ItemImageRef } from "@/lib/itemImageUrl";

/** The customer's side of the Online Shop: the shop's items as cards with photos, price and
 *  stock; a cart; and a short form (name, phone, address) that sends the order. Written in
 *  Myanmar first, for the shop's own customers. */

interface ShopItem {
  id: string; name: string; description: string; category: string; price: string; stock: number; images: ItemImageRef[]; model: string; variant: string;
  /** Parent of a sub-category ("Phone" for Second), so a second-hand phone is not grouped. */
  parentCategory?: string;
  /** An IMEI phone is one unit: its own card, never a colour/GB variant of another. */
  trackSerial?: boolean;
}
interface ShopLink { kind: "facebook" | "messenger" | "telegram" | "viber" | "tiktok"; href: string }
interface ShopInfo {
  name: string; logo: string; address: string; phone: string; intro: string; delivery: string; payment: string;
  cover: string; mapHref: string; links: ShopLink[]; gameTopupUrl: string;
}

const imageUrl = (im: ItemImageRef, width = 1200) => imageThumbUrl(im.url, width);
/** Each site's own name and colour, so a customer knows the button at a glance. */
const LINK_STYLE: Record<ShopLink["kind"], { label: string; className: string }> = {
  facebook: { label: "Facebook", className: "bg-[#1877F2]" },
  messenger: { label: "Messenger", className: "bg-[#0084FF]" },
  telegram: { label: "Telegram", className: "bg-[#229ED9]" },
  viber: { label: "Viber", className: "bg-[#7360F2]" },
  tiktok: { label: "TikTok", className: "bg-black" },
};
const chip = "flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium";
const card = "rounded-[20px] border border-[#DCE3D8] bg-white shadow-[0_2px_16px_rgba(20,22,19,0.05)] dark:border-night-750 dark:bg-night-850";
const field = "min-h-11 w-full rounded-full border border-[#DCE3D8] dark:border-night-700 bg-white dark:bg-night-800 px-4 py-2.5 text-base text-[#141613] dark:text-zinc-100 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:opacity-60";
const fieldError = "border-red-400 focus:border-red-500 focus:ring-red-500/20 dark:border-red-400/60";

type SortKey = "default" | "price-asc" | "price-desc" | "name";
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "default", label: "ပုံမှန်အတိုင်း" },
  { value: "price-asc", label: "ဈေးနည်း → များ" },
  { value: "price-desc", label: "ဈေးများ → နည်း" },
  { value: "name", label: "အမည်အလိုက်" },
];
interface DoneOrder { orderNo: string; total: string; lines: { name: string; quantity: number; price: string }[] }
interface CategoryStat { name: string; count: number; low: string; thumb: string }
const PAGE_SIZE = 24;
const CATEGORY_CARDS_SHOWN = 6;

export function ShopFront({ slug, shop, items: firstPage, total: firstTotal, totalItems, categories: catStats, featured }: {
  slug: string; shop: ShopInfo; items: ShopItem[]; total: number; totalItems: number;
  categories: CategoryStat[]; featured: ShopItem | null;
}) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [viewing, setViewing] = useState<ModelGroup<ShopItem> | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [sort, setSort] = useState<SortKey>("default");
  const [done, setDone] = useState<DoneOrder | null>(null);
  // One page at a time from the server, however big the catalogue: filter, search and
  // sort happen there, "load more" appends the next page.
  const [items, setItems] = useState(firstPage);
  const [total, setTotal] = useState(firstTotal);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [catsExpanded, setCatsExpanded] = useState(false);
  const [catQ, setCatQ] = useState("");
  // Every item ever loaded, so the cart keeps its lines when the page/filter changes.
  const [known, setKnown] = useState<Record<string, ShopItem>>(() =>
    Object.fromEntries([...firstPage, ...(featured ? [featured] : [])].map((i) => [i.id, i])));
  const requestSeq = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const selectedChipRef = useRef<HTMLButtonElement | null>(null);

  const fetchPage = useCallback(async (nextPage: number, append: boolean) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError("");
    try {
      const params = new URLSearchParams({ page: String(nextPage), pageSize: String(PAGE_SIZE), sort });
      if (category) params.set("category", category);
      if (q.trim()) params.set("search", q.trim());
      const res = await fetch(`/api/public/shop/${encodeURIComponent(slug)}/products?${params}`);
      const data = await res.json().catch(() => null) as { ok?: boolean; items?: ShopItem[]; total?: number; error?: string } | null;
      if (!res.ok || !data?.ok || !data.items) throw new Error(data?.error ?? "ပစ္စည်းများ တင်၍ မရပါ");
      if (seq !== requestSeq.current) return; // a newer filter already answered
      const fresh = data.items;
      setKnown((k) => ({ ...k, ...Object.fromEntries(fresh.map((i) => [i.id, i])) }));
      setItems((prev) => append ? [...prev, ...fresh.filter((i) => !prev.some((p) => p.id === i.id))] : fresh);
      setTotal(data.total ?? fresh.length);
      setPage(nextPage);
    } catch (e) {
      if (seq === requestSeq.current) setLoadError(e instanceof Error ? e.message : "ပစ္စည်းများ တင်၍ မရပါ");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [slug, category, q, sort]);

  // Search/category/sort start again at page 1 (debounced for typing). The first
  // render already has page 1 from the server, so it is not fetched again.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    const t = setTimeout(() => { void fetchPage(1, false); }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [fetchPage, q]);

  const hasMore = items.length < total;
  const loadMore = useCallback(() => {
    if (!loading && items.length < total) void fetchPage(page + 1, true);
  }, [loading, items.length, total, page, fetchPage]);

  // Infinite scroll where it works; the button under the grid is the fallback.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => { if (entries[0].isIntersecting) loadMore(); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  useEffect(() => {
    selectedChipRef.current?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [category]);

  const categories = catStats.map((c) => c.name);
  const needle = q.trim();
  const groups = groupByModel(items);
  const clearFilters = () => { setQ(""); setCategory(""); };
  const lines = Object.entries(cart).flatMap(([id, quantity]) => { const item = known[id]; return item && quantity > 0 ? [{ item, quantity }] : []; });
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const totalMoney = lines.reduce((t, l) => t + BigInt(l.item.price) * BigInt(l.quantity), 0n);

  const catNeedle = catQ.trim().toLowerCase();
  const matchedCats = catNeedle ? catStats.filter((c) => c.name.toLowerCase().includes(catNeedle)) : catStats;
  const shownCats = catsExpanded || catNeedle ? matchedCats : matchedCats.slice(0, CATEGORY_CARDS_SHOWN);
  const hiddenCats = matchedCats.length - shownCats.length;

  const setQty = (item: ShopItem, quantity: number) =>
    setCart((c) => ({ ...c, [item.id]: Math.max(0, Math.min(item.stock, quantity)) }));

  if (done) {
    const doneCount = done.lines.reduce((n, l) => n + l.quantity, 0);
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#EEF2EC] dark:bg-night-900 p-4">
        <div className="w-full max-w-md space-y-4 rounded-[24px] border border-[#DCE3D8] bg-white dark:border-night-750 dark:bg-night-850 p-5 text-center shadow-[0_8px_32px_rgba(20,22,19,0.08)] sm:p-6">
          <CheckCircle2 size={56} className="mx-auto text-green-600 dark:text-emerald-400" />
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-zinc-100">မှာယူမှု လက်ခံရရှိပါပြီ</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">ဆိုင်မှ မကြာမီ ဖုန်းဆက်ပြီး အတည်ပြုပေးပါမည်။ Order No. ကို မှတ်ထားပေးပါ။</p>
          </div>
          <div className="rounded-2xl bg-[#F4F6F0] dark:bg-night-800/60 p-3">
            <div className="text-xs text-gray-500 dark:text-zinc-400">Order No.</div>
            <div className="break-all font-mono text-2xl font-bold text-gray-900 dark:text-zinc-100">{done.orderNo}</div>
          </div>
          {done.lines.length > 0 && (
            <div className="rounded-2xl border border-[#DCE3D8] dark:border-night-750 p-3 text-left">
              <p className="text-sm font-bold">မှာယူထားသော ပစ္စည်းများ ({doneCount} ခု)</p>
              <ul className="mt-2 space-y-1.5 text-sm">
                {done.lines.map((l, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{l.name} <span className="text-gray-500 dark:text-zinc-400">× {l.quantity}</span></span>
                    <span className="shrink-0 tabular-nums">{fmtMoney((BigInt(l.price) * BigInt(l.quantity)).toString())} ကျပ်</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex items-baseline justify-between border-t border-[#EEF2EC] dark:border-night-800 pt-2 font-bold">
                <span>စုစုပေါင်း</span>
                <span className="tabular-nums text-brand-600 dark:text-brand-400">{fmtMoney(done.total)} ကျပ်</span>
              </div>
            </div>
          )}
          <div className="rounded-2xl bg-[#F4F6F0] dark:bg-night-800/60 p-3 text-left">
            <p className="text-sm font-bold">နောက်တစ်ဆင့်</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-gray-600 dark:text-zinc-300">
              <li>ဆိုင်မှ ဖုန်းဆက်၍ ပစ္စည်းနှင့် ပို့ဆောင်ခကို အတည်ပြုပါမည်။</li>
              <li>အတည်ပြုပြီးနောက် ပို့ဆောင်ပေးမည် (သို့) ဆိုင်တွင် လာယူနိုင်ပါသည်။</li>
              <li>ငွေကို အတည်ပြုပြီးမှသာ ပေးချေရပါမည်။</li>
            </ol>
          </div>
          {shop.phone && <a href={`tel:${shop.phone.replace(/[^\d+]/g, "")}`} className="flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#DCE3D8] dark:border-night-700 font-medium text-gray-700 dark:text-zinc-200"><Phone size={16} />{shop.phone}</a>}
          <button type="button" onClick={() => { setDone(null); setCart({}); }} className="min-h-12 w-full rounded-full bg-brand-600 font-semibold text-white">ဆက်ဝယ်မည်</button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-[#EEF2EC] pb-28 motion-safe:scroll-smooth text-[#141613] dark:bg-night-900 dark:text-zinc-100">
      {/* Sticky pill header */}
      <header className="sticky top-0 z-30 px-4 pt-3">
        <div className="mx-auto flex max-w-6xl items-center gap-2 rounded-full border border-[#DCE3D8] bg-white/95 py-2 pl-2 pr-2 shadow-[0_4px_24px_rgba(20,22,19,0.07)] backdrop-blur dark:border-night-750 dark:bg-night-850/95 sm:gap-3 sm:pl-3">
          <a href="#top" className="flex min-w-0 items-center gap-2.5">
            {shop.logo
              // eslint-disable-next-line @next/next/no-img-element -- the shop's own logo route
              ? <img src={shop.logo} alt="" className="h-11 w-11 shrink-0 rounded-2xl object-contain ring-1 ring-[#DCE3D8] dark:ring-night-750" />
              : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white"><ShoppingBag size={22} /></span>}
            <span className="hidden max-w-40 truncate font-bold sm:block">{shop.name}</span>
          </a>
          <label className="relative min-w-0 flex-1">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B7168] dark:text-zinc-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }} placeholder="ပစ္စည်း ရှာရန်…" inputMode="search" enterKeyHint="search" aria-label="ပစ္စည်း ရှာရန်" className={cn("min-h-11 w-full rounded-full border border-[#DCE3D8] bg-[#F4F6F0] pl-10 text-base outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800", q ? "pr-11" : "pr-3")} />
            {q && (
              <button type="button" onClick={() => setQ("")} aria-label="ရှာဖွေမှု ရှင်းမည်" className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-[#6B7168] dark:text-zinc-400">
                <X size={18} />
              </button>
            )}
          </label>
          <nav className="hidden shrink-0 items-center gap-1 rounded-full bg-[#F4F6F0] p-1 text-sm font-medium dark:bg-night-800 lg:flex">
            <a href="#categories" className="rounded-full px-3 py-2 hover:bg-white dark:hover:bg-night-750">အမျိုးအစား</a>
            <a href="#products" className="rounded-full px-3 py-2 hover:bg-white dark:hover:bg-night-750">ပစ္စည်းများ</a>
            <a href="#info" className="rounded-full px-3 py-2 hover:bg-white dark:hover:bg-night-750">ဆိုင်အကြောင်း</a>
          </nav>
          {shop.phone && <a href={`tel:${shop.phone.replace(/[^\d+]/g, "")}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#DCE3D8] text-brand-700 dark:border-night-700 dark:text-brand-300" aria-label="Call the shop"><Phone size={18} /></a>}
          <button type="button" disabled={count === 0} onClick={() => setCheckout(true)} className="relative flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-brand-600 px-3.5 font-semibold text-white disabled:bg-[#DCE3D8] disabled:text-[#6B7168] dark:disabled:bg-night-700" aria-label="Cart">
            <ShoppingBag size={18} /><span className="hidden sm:inline">ခြင်း</span>
            {count > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-bold text-brand-700">{count}</span>}
          </button>
        </div>
      </header>

      {/* Hero */}
      <section id="top" className="mx-auto grid max-w-6xl items-center gap-6 px-4 pb-6 pt-8 sm:pt-12 lg:grid-cols-2 lg:gap-10">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE3D8] bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 dark:border-night-750 dark:bg-night-850 dark:text-brand-300"><ShieldCheck size={14} />ဆိုင်မှ တိုက်ရိုက် မှာယူနိုင်သည်</span>
          <h1 className="mt-4 text-4xl font-extrabold leading-[1.15] tracking-tight sm:text-5xl">{shop.name}</h1>
          <p className="mt-3 max-w-xl text-base leading-relaxed text-[#6B7168] dark:text-zinc-400">{shop.intro || "ပစ္စည်းရွေး၊ ခြင်းထဲထည့်ပြီး မှာယူလိုက်ပါ။ ဆိုင်မှ ဖုန်းဆက်ပြီး အတည်ပြုပေးပါမည်။"}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <a href="#products" className="flex min-h-11 items-center rounded-full bg-brand-600 px-5 font-semibold text-white shadow-[0_6px_20px_rgba(12,122,59,0.25)]">ပစ္စည်းများ ကြည့်မည်</a>
            {shop.phone && <a href={`tel:${shop.phone.replace(/[^\d+]/g, "")}`} className="flex min-h-11 items-center gap-1.5 rounded-full border border-[#DCE3D8] bg-white px-5 font-semibold dark:border-night-750 dark:bg-night-850"><Phone size={16} />{shop.phone}</a>}
            <PwaInstall
              pill
              label="App Install လုပ်မည်"
              appName={shop.name}
              warmUrl={`/shop/${encodeURIComponent(slug)}`}
              serviceWorkerUrl={`/shop/${encodeURIComponent(slug)}/sw.js`}
              iosHint="Safari မှာ Share နှိပ်ပြီး “Add to Home Screen” ရွေးပါ — ဆိုင် logo နဲ့ App ပေါ်ပါမည်။"
            />
          </div>
          <dl className="mt-7 grid max-w-md grid-cols-3 gap-3 text-center sm:text-left">
            <div><dt className="text-xs text-[#6B7168] dark:text-zinc-400">ပစ္စည်း</dt><dd className="text-xl font-extrabold tabular-nums">{totalItems}</dd></div>
            <div><dt className="text-xs text-[#6B7168] dark:text-zinc-400">အမျိုးအစား</dt><dd className="text-xl font-extrabold tabular-nums">{categories.length}</dd></div>
            <div><dt className="text-xs text-[#6B7168] dark:text-zinc-400">ငွေချေ</dt><dd className="text-xl font-extrabold">အတည်ပြုပြီး</dd></div>
          </dl>
        </div>
        <div className={cn(card, "overflow-hidden rounded-[24px]")}>
          <div className="flex items-center gap-1.5 border-b border-[#EEF2EC] px-4 py-3 dark:border-night-800">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DCE3D8]" /><span className="h-2.5 w-2.5 rounded-full bg-[#DCE3D8]" /><span className="h-2.5 w-2.5 rounded-full bg-brand-500" />
            <span className="ml-2 truncate text-xs font-medium text-[#6B7168] dark:text-zinc-400">{shop.name}</span>
          </div>
          {shop.cover
            // eslint-disable-next-line @next/next/no-img-element -- the shop's own cover route
            ? <img src={shop.cover} alt={shop.name} className="aspect-[16/9] w-full object-cover" />
            : <div className="flex aspect-[16/9] items-center justify-center bg-[#F4F6F0] dark:bg-night-800">{shop.logo
              // eslint-disable-next-line @next/next/no-img-element -- the shop's own logo route
              ? <img src={shop.logo} alt="" className="max-h-32 object-contain" />
              : <ShoppingBag size={56} className="text-brand-600" />}</div>}
          <div className="space-y-2 p-4">
            {shop.address && <p className="flex items-start gap-1.5 text-sm text-[#6B7168] dark:text-zinc-400"><MapPin size={15} className="mt-0.5 shrink-0 text-brand-600" />{shop.address}</p>}
            {(shop.mapHref || shop.links.length > 0) && (
              <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                {shop.mapHref && <a href={shop.mapHref} target="_blank" rel="noopener noreferrer" className={cn(chip, "border border-[#DCE3D8] dark:border-night-700")}><Navigation size={15} className="text-red-500" />ဆိုင်တည်နေရာ</a>}
                {shop.links.map((l) => (
                  <a key={l.kind} href={l.href} {...(l.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={cn(chip, "text-white", LINK_STYLE[l.kind].className)}>{LINK_STYLE[l.kind].label}</a>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {shop.gameTopupUrl && (
        <div className="mx-auto max-w-6xl px-4 pb-4">
          <a href={shop.gameTopupUrl} className="flex min-h-11 items-center gap-3 rounded-[20px] bg-[#141613] p-4 text-white shadow-[0_8px_28px_rgba(20,22,19,0.18)] dark:bg-night-850 dark:ring-1 dark:ring-night-750">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10"><Gamepad2 size={24} /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">ဂိမ်းဖြည့်ငွေ · Game Top-up</span><span className="block truncate text-xs text-white/70">Mobile Legends, PUBG နှင့် အခြားဂိမ်းများ ဖြည့်ရန်</span></span>
            <ChevronRight size={20} className="shrink-0" />
          </a>
        </div>
      )}

      {/* Dark featured banner */}
      {featured ? (
        <section className="mx-auto max-w-6xl px-4 pb-6">
          <div className="grid items-center gap-4 overflow-hidden rounded-[24px] bg-[#141613] p-5 text-white shadow-[0_12px_36px_rgba(20,22,19,0.22)] dark:bg-night-850 dark:ring-1 dark:ring-night-750 sm:grid-cols-[1fr_auto] sm:p-7">
            <div className="min-w-0">
              <span className="inline-block rounded-full bg-brand-600 px-3 py-1 text-xs font-bold">အထူးပစ္စည်း</span>
              <h2 className="mt-3 line-clamp-2 text-2xl font-extrabold leading-snug [overflow-wrap:anywhere]">{featured.name}</h2>
              <p className="mt-1 text-sm text-white/70">{featured.category}{featured.stock < UNLIMITED_STOCK ? ` · ကျန် ${featured.stock} ခု` : ""}</p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className="text-2xl font-extrabold tabular-nums">{fmtMoney(featured.price)} ကျပ်</span>
                {(cart[featured.id] ?? 0) > 0 ? (
                  <div className="w-36"><Stepper value={cart[featured.id]} max={featured.stock} onChange={(n) => setQty(featured, n)} /></div>
                ) : (
                  <button type="button" disabled={featured.stock <= 0} onClick={() => setQty(featured, 1)} className="min-h-11 rounded-full bg-white px-5 font-bold text-[#141613] disabled:opacity-50">{featured.stock <= 0 ? "ကုန်သွားပါပြီ" : "ဝယ်မည်"}</button>
                )}
              </div>
            </div>
            {featured.images[0] && (
              // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
              <img src={imageUrl(featured.images[0], 800)} alt={featured.name} loading="lazy" referrerPolicy="no-referrer" className="h-36 w-full rounded-[18px] object-cover sm:h-44 sm:w-56" />
            )}
          </div>
        </section>
      ) : null}

      {/* Category cards */}
      {catStats.length > 1 && (
        <section id="categories" className="mx-auto max-w-6xl scroll-mt-24 px-4 pb-6">
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 className="text-2xl font-extrabold">အမျိုးအစားများ</h2>
            {category && <button type="button" onClick={() => setCategory("")} className="min-h-11 shrink-0 rounded-full border border-[#DCE3D8] bg-white px-4 text-sm font-semibold dark:border-night-750 dark:bg-night-850">အားလုံး ပြမည်</button>}
          </div>
          {catStats.length > 12 && (
            <label className="relative mb-3 block max-w-sm">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B7168] dark:text-zinc-500" />
              <input value={catQ} onChange={(e) => setCatQ(e.target.value)} placeholder="အမျိုးအစား ရှာရန်…" aria-label="အမျိုးအစား ရှာရန်" className="min-h-11 w-full rounded-full border border-[#DCE3D8] bg-white pl-10 pr-4 text-base outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-750 dark:bg-night-850" />
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {shownCats.map((c) => {
              const open = category === c.name;
              return (
                <div key={c.name} className={cn(card, open && "ring-2 ring-brand-500/40")}>
                  <button type="button" onClick={() => setCategory(open ? "" : c.name)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-3 p-3 text-left">
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#F4F6F0] dark:bg-night-800">
                      {c.thumb
                        // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
                        ? <img src={imageThumbUrl(c.thumb, 400)} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                        : <ShoppingBag size={24} className="text-brand-600" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{c.name}</span>
                      <span className="block text-xs text-[#6B7168] dark:text-zinc-400">ပစ္စည်း {c.count} မျိုး</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[11px] text-[#6B7168] dark:text-zinc-400">စတင်ဈေး</span>
                      <span className="block font-extrabold tabular-nums text-brand-700 dark:text-brand-300">{fmtMoney(c.low)}</span>
                    </span>
                    <ChevronDown size={18} className={cn("shrink-0 text-[#6B7168] transition-transform", open && "rotate-180")} />
                  </button>
                  <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                    <div className="overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2EC] px-4 py-2 dark:border-night-800">
                        <p className="text-sm text-[#6B7168] dark:text-zinc-400">ဒီအမျိုးအစား ပစ္စည်း {c.count} မျိုး အောက်မှာ ပြထားပါသည်။</p>
                        <a href="#products" tabIndex={open ? 0 : -1} aria-hidden={!open} className="flex min-h-11 items-center rounded-full bg-brand-600 px-4 text-sm font-semibold text-white">ပစ္စည်းများ ကြည့်မည်</a>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {matchedCats.length === 0 && <p className="py-4 text-center text-sm text-[#6B7168] dark:text-zinc-400">“{catQ.trim()}” နှင့် ကိုက်ညီသော အမျိုးအစား မရှိပါ</p>}
          {(hiddenCats > 0 || (catsExpanded && !catNeedle && catStats.length > CATEGORY_CARDS_SHOWN)) && (
            <button type="button" onClick={() => setCatsExpanded((v) => !v)} aria-expanded={catsExpanded} className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full border border-[#DCE3D8] bg-white font-semibold dark:border-night-750 dark:bg-night-850">
              {catsExpanded ? "အမျိုးအစားများ ခေါက်သိမ်းမည်" : `နောက်ထပ် အမျိုးအစားများ (${hiddenCats})`}
              <ChevronDown size={18} className={cn("transition-transform", catsExpanded && "rotate-180")} />
            </button>
          )}
        </section>
      )}

      {/* Products */}
      <section id="products" className="mx-auto max-w-6xl scroll-mt-24 px-4">
        {catStats.length > 1 && (
          <div className="sticky top-[4.75rem] z-20 -mx-4 mb-3 bg-[#EEF2EC]/95 px-4 py-2 backdrop-blur dark:bg-night-900/95">
            <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]" role="tablist" aria-label="အမျိုးအစားများ">
              {[{ name: "", count: totalItems }, ...catStats].map((c) => (
                <button
                  key={c.name || "all"}
                  ref={category === c.name ? selectedChipRef : undefined}
                  type="button"
                  role="tab"
                  aria-selected={category === c.name}
                  onClick={() => setCategory(c.name)}
                  className={cn("flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-sm font-semibold", category === c.name ? "border-brand-600 bg-brand-600 text-white" : "border-[#DCE3D8] bg-white text-[#141613] dark:border-night-750 dark:bg-night-850 dark:text-zinc-100")}
                >
                  {c.name || "အားလုံး"}
                  <span className={cn("rounded-full px-1.5 text-[11px] font-bold tabular-nums", category === c.name ? "bg-white/25" : "bg-[#EEF2EC] text-[#6B7168] dark:bg-night-800 dark:text-zinc-400")}>{c.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate text-2xl font-extrabold">{category || "ပစ္စည်းများ"}</h2>
            <p className="text-xs text-[#6B7168] dark:text-zinc-400" aria-live="polite">ပစ္စည်း {total} မျိုး · ပြထားသည် {items.length}/{total}{needle ? ` · “${q.trim()}” ရှာထားသည်` : ""}</p>
          </div>
          <label className="relative shrink-0">
            <span className="sr-only">စီရန်</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="ပစ္စည်း စီရန်" className="min-h-11 max-w-[11.5rem] appearance-none rounded-full border border-[#DCE3D8] bg-white py-2.5 pl-4 pr-10 text-sm font-semibold outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-750 dark:bg-night-850">
              {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[#6B7168] dark:text-zinc-400" />
          </label>
        </div>
        {(needle || category) && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {category && (
              <button type="button" onClick={() => setCategory("")} className="flex min-h-11 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-sm font-semibold text-white">{category}<X size={15} aria-hidden="true" /></button>
            )}
            {needle && (
              <button type="button" onClick={() => setQ("")} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-[#DCE3D8] bg-white px-4 text-sm font-semibold dark:border-night-750 dark:bg-night-850"><span className="truncate">“{q.trim()}”</span><X size={15} aria-hidden="true" /></button>
            )}
            <button type="button" onClick={clearFilters} className="min-h-11 rounded-full px-3 text-sm font-semibold text-brand-700 underline underline-offset-2 dark:text-brand-300">အားလုံး ရှင်းမည်</button>
          </div>
        )}
        {loadError && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[20px] border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
            <span>{loadError}</span>
            <button type="button" onClick={() => void fetchPage(items.length ? page + 1 : 1, items.length > 0)} className="min-h-11 rounded-full bg-white px-4 font-semibold text-red-700 dark:bg-night-850 dark:text-red-300">ပြန်စမ်းမည်</button>
          </div>
        )}
        {loading && items.length === 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="ပစ္စည်းများ တင်နေသည်">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className={cn(card, "animate-pulse p-2")}><div className="aspect-square rounded-[14px] bg-[#EEF2EC] dark:bg-night-800" /><div className="mx-1.5 mb-2 mt-3 h-4 rounded-full bg-[#EEF2EC] dark:bg-night-800" /><div className="mx-1.5 mb-1.5 h-11 rounded-full bg-[#EEF2EC] dark:bg-night-800" /></div>
            ))}
          </div>
        ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {groups.map((g) => {
          const item = g.items[0];
          const many = g.items.length > 1;
          const stock = g.items.reduce((n, it) => n + it.stock, 0);
          const inCart = many ? g.items.reduce((n, it) => n + (cart[it.id] ?? 0), 0) : cart[item.id] ?? 0;
          const out = stock <= 0;
          const cover = g.items.find((it) => it.images.length)?.images[0];
          const { low, high } = priceSpan(g.items.map((it) => BigInt(it.price)));
          return (
            <div key={g.key} className={cn(card, "flex flex-col overflow-hidden rounded-[20px] p-2", out && "opacity-60")}>
              <button type="button" onClick={() => setViewing(g)} className="relative aspect-square overflow-hidden rounded-[14px] bg-[#F4F6F0] dark:bg-night-800">
                {cover
                  // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
                  ? <img src={imageUrl(cover, 400)} alt={g.model} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                  : <ShoppingBag size={32} className="absolute inset-0 m-auto text-brand-600/50" />}
                <span className={cn("absolute left-2 top-2 rounded-full px-2.5 py-1 text-[11px] font-bold", out ? "bg-[#141613]/85 text-white" : stock <= 3 && stock < UNLIMITED_STOCK ? "bg-amber-100/95 text-amber-800" : "bg-white/95 text-brand-700")}>{out ? "ကုန်သွားပါပြီ" : stock <= 3 && stock < UNLIMITED_STOCK ? `ကျန် ${stock} ခုသာ` : "ရနိုင်သည်"}</span>
                {many && <span className="absolute bottom-2 left-2 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#141613]">{g.items.length} မျိုး</span>}
              </button>
              <div className="flex flex-1 flex-col gap-1.5 px-1.5 pb-1.5 pt-2.5">
                <button type="button" onClick={() => setViewing(g)} className="line-clamp-2 min-h-11 text-left text-sm font-bold leading-tight [overflow-wrap:anywhere]">{g.model}</button>
                <div className="flex items-baseline justify-between gap-1">
                  <span className="text-base font-extrabold text-[#141613] tabular-nums dark:text-zinc-100">{low === high ? fmtMoney(low.toString()) : `${fmtMoney(low.toString())}+`} <span className="text-xs font-medium text-[#6B7168] dark:text-zinc-400">ကျပ်</span></span>
                  {!out && stock > 3 && stock < UNLIMITED_STOCK && <span className="shrink-0 text-[11px] text-[#6B7168] dark:text-zinc-400">ကျန် {stock}</span>}
                </div>
                <div className="mt-auto pt-1">
                  {many ? (
                    <button type="button" disabled={out} onClick={() => setViewing(g)} className="flex min-h-11 w-full items-center justify-center gap-1 rounded-full bg-brand-600 text-sm font-bold text-white disabled:bg-[#DCE3D8] disabled:text-[#6B7168] dark:disabled:bg-night-700">
                      {out ? "ကုန်သွားပါပြီ" : inCart > 0 ? `ခြင်းထဲ ${inCart} · ရွေးမည်` : "အမျိုးအစား ရွေးမည်"}
                    </button>
                  ) : inCart > 0 ? (
                    <Stepper value={inCart} max={item.stock} onChange={(n) => setQty(item, n)} />
                  ) : (
                    <button type="button" disabled={out} onClick={() => setQty(item, 1)} className="flex min-h-11 w-full items-center justify-center gap-1 rounded-full bg-brand-600 text-sm font-bold text-white disabled:bg-[#DCE3D8] disabled:text-[#6B7168] dark:disabled:bg-night-700">
                      {out ? "ကုန်သွားပါပြီ" : <><Plus size={16} />ခြင်းထဲထည့်</>}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {!loading && items.length === 0 && (
          <div className={cn(card, "col-span-full px-4 py-12 text-center")}>
            <Search size={36} className="mx-auto text-brand-600/60" />
            <p className="mt-3 font-bold">{totalItems ? "ပစ္စည်း မတွေ့ပါ" : "ပစ္စည်းများ မကြာမီ တင်ပေးပါမည်"}</p>
            {totalItems > 0 && (
              <>
                <p className="mx-auto mt-1 max-w-sm text-sm text-[#6B7168] dark:text-zinc-400">
                  {needle && category ? `“${q.trim()}” ကို ${category} ထဲမှာ မတွေ့ပါ။ စာလုံးပေါင်း စစ်ကြည့်ပါ (သို့) စစ်ထုတ်ထားတာတွေ ရှင်းပြီး ပြန်ရှာပါ။`
                    : needle ? `“${q.trim()}” နှင့် ကိုက်ညီသော ပစ္စည်း မရှိပါ။ စာလုံးပေါင်း စစ်ကြည့်ပါ (သို့) အခြားအမည် ရှာကြည့်ပါ။`
                    : "ဒီအမျိုးအစားမှာ ပစ္စည်း မရှိသေးပါ။"}
                </p>
                <button type="button" onClick={clearFilters} className="mt-4 min-h-11 rounded-full bg-brand-600 px-5 font-semibold text-white">ပစ္စည်းအားလုံး ပြမည်</button>
              </>
            )}
          </div>
        )}
        </div>
        )}
        <div ref={sentinelRef} aria-hidden="true" />
        {hasMore && (
          <div className="pt-5 text-center">
            <button type="button" disabled={loading} onClick={loadMore} className="inline-flex min-h-12 items-center gap-2 rounded-full bg-brand-600 px-6 font-bold text-white disabled:opacity-60">
              {loading ? <><Loader2 size={18} className="animate-spin" />တင်နေသည်…</> : "နောက်ထပ် ပြမည်"}
            </button>
            <p className="mt-2 text-xs text-[#6B7168] dark:text-zinc-400" aria-live="polite">ပြထားသည် {items.length}/{total} မျိုး</p>
          </div>
        )}
        {!hasMore && total > PAGE_SIZE && (
          <p className="pt-5 text-center text-xs text-[#6B7168] dark:text-zinc-400">ပစ္စည်း {total} မျိုး အားလုံး ပြပြီးပါပြီ</p>
        )}
      </section>

      {/* Trust / info */}
      <section id="info" className="mx-auto max-w-6xl scroll-mt-24 px-4 pt-8">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className={cn(card, "p-4")}><ShieldCheck size={20} className="text-brand-600" /><p className="mt-2 font-bold">အတည်ပြုပြီးမှ ငွေချေ</p><p className="mt-0.5 text-sm text-[#6B7168] dark:text-zinc-400">ဆိုင်မှ ဖုန်းဆက် အတည်ပြုပြီးမှသာ ငွေချေရပါမည်။</p></div>
          <div className={cn(card, "p-4")}><Truck size={20} className="text-brand-600" /><p className="mt-2 font-bold">ပို့ဆောင်မှု</p><p className="mt-0.5 text-sm text-[#6B7168] dark:text-zinc-400">{shop.delivery || "ပို့ဆောင်မှု အသေးစိတ်ကို ဆိုင်သို့ မေးမြန်းနိုင်ပါသည်။"}</p></div>
          <div className={cn(card, "p-4")}><Wallet size={20} className="text-brand-600" /><p className="mt-2 font-bold">ငွေပေးချေမှု</p><p className="mt-0.5 text-sm text-[#6B7168] dark:text-zinc-400">{shop.payment || "ငွေပေးချေမှု အသေးစိတ်ကို ဆိုင်သို့ မေးမြန်းနိုင်ပါသည်။"}</p></div>
        </div>
      </section>
      <footer className="mx-auto max-w-6xl px-4 pb-4 pt-8 text-center">
        <p className="font-bold">{shop.name}</p>
        {shop.address && <p className="mt-1 text-xs text-[#6B7168] dark:text-zinc-400">{shop.address}</p>}
        <p className="mt-3 text-[11px] text-[#6B7168] dark:text-zinc-500">Powered by Mahar Mini POS</p>
      </footer>

      {/* Cart bar */}
      {count > 0 && !checkout && (
        <div className="fixed inset-x-0 bottom-0 z-30 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => setCheckout(true)} className="mx-auto flex w-full max-w-md items-center gap-3 rounded-full bg-brand-600 px-4 py-2.5 text-white shadow-[0_10px_32px_rgba(12,122,59,0.35)]">
            <span className="relative"><ShoppingBag size={22} /><span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[11px] font-bold">{count}</span></span>
            <span className="min-w-0 flex-1 text-left text-lg font-bold tabular-nums">{fmtMoney(totalMoney.toString())} ကျပ်</span>
            <span className="rounded-full bg-white px-4 py-2 text-brand-700 text-sm font-semibold">မှာယူမည်</span>
          </button>
        </div>
      )}

      {viewing && <ItemSheet group={viewing} cart={cart} onQty={setQty} onClose={() => setViewing(null)} />}
      {checkout && (
        <Checkout
          slug={slug}
          lines={lines}
          total={totalMoney}
          onQty={setQty}
          onClose={() => setCheckout(false)}
          onDone={(r) => { setCheckout(false); setDone(r); }}
        />
      )}
    </main>
  );
}

function Stepper({ value, max, onChange }: { value: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex min-h-11 items-center overflow-hidden rounded-full border border-brand-200 dark:border-brand-500/30 bg-brand-50 dark:bg-brand-500/10">
      <button type="button" onClick={() => onChange(value - 1)} className="flex h-11 w-11 items-center justify-center text-brand-700 dark:text-brand-300" aria-label="One less"><Minus size={16} /></button>
      <span aria-live="polite" className="flex-1 text-center font-semibold tabular-nums text-brand-700 dark:text-brand-300">{value}</span>
      <button type="button" disabled={value >= max} onClick={() => onChange(value + 1)} className="flex h-11 w-11 items-center justify-center text-brand-700 dark:text-brand-300 disabled:opacity-30" aria-label="One more"><Plus size={16} /></button>
    </div>
  );
}

/** A bottom sheet on a phone, a centred panel on a computer. The footer, when given,
 *  stays pinned under the scrolling body so the main action is always reachable. */
function Sheet({ children, onClose, title, footer }: { children: React.ReactNode; onClose: () => void; title: string; footer?: React.ReactNode }) {
  return (
    <div className="animate-backdrop-in fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="animate-modal-in flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] bg-white dark:bg-night-850 sm:rounded-[24px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#EEF2EC] dark:border-night-750 bg-white dark:bg-night-850 py-1.5 pl-4 pr-1.5">
          <h2 className="min-w-0 truncate font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-500 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-night-800" aria-label="ပိတ်မည်"><X size={20} /></button>
        </div>
        <div className="min-h-0 overflow-y-auto">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-[#EEF2EC] dark:border-night-750 bg-white dark:bg-night-850 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

function ItemSheet({ group, cart, onQty, onClose }: {
  group: ModelGroup<ShopItem>; cart: Record<string, number>;
  onQty: (item: ShopItem, n: number) => void; onClose: () => void;
}) {
  const [chosen, setChosen] = useState(() => group.items.find((it) => it.stock > 0)?.id ?? group.items[0].id);
  const [shown, setShown] = useState(0);
  const item = group.items.find((it) => it.id === chosen) ?? group.items[0];
  const inCart = cart[item.id] ?? 0;
  return (
    <Sheet
      title={group.model}
      onClose={onClose}
      footer={item.stock > 0
        ? (inCart > 0
          ? <Stepper value={inCart} max={item.stock} onChange={(n) => onQty(item, n)} />
          : <button type="button" onClick={() => onQty(item, 1)} className="flex min-h-12 w-full items-center justify-center gap-1 rounded-full bg-brand-600 font-semibold text-white"><Plus size={18} />ခြင်းထဲထည့် · {fmtMoney(item.price)} ကျပ်</button>)
        : <button type="button" disabled className="min-h-12 w-full rounded-full bg-[#DCE3D8] font-semibold text-[#6B7168] dark:bg-night-700 dark:text-zinc-400">ကုန်သွားပါပြီ</button>}
    >
      <div className="aspect-square bg-[#F4F6F0] dark:bg-night-800">
        {item.images[shown]
          // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
          ? <img src={imageUrl(item.images[shown])} alt={item.name} referrerPolicy="no-referrer" className="h-full w-full object-contain" />
          : <ShoppingBag size={48} className="m-auto h-full text-gray-300" />}
      </div>
      {item.images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto px-4 pt-3">
          {item.images.map((im, i) => (
            <button key={im.id} type="button" onClick={() => setShown(i)} className={cn("h-16 w-16 shrink-0 overflow-hidden rounded-2xl ring-2", i === shown ? "ring-brand-600" : "ring-transparent")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route */}
              <img src={imageUrl(im, 200)} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
      <div className="space-y-3 p-4">
        {group.items.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {group.items.map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => { setChosen(it.id); setShown(0); }}
                className={cn(
                  "min-h-11 rounded-full border px-4 py-1.5 text-sm font-semibold",
                  it.id === item.id ? "border-brand-600 bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-300" : "border-[#DCE3D8] dark:border-night-750 text-gray-700 dark:text-zinc-200",
                  it.stock <= 0 && "opacity-50 line-through"
                )}
              >
                {variantLabel(it)}{cart[it.id] ? ` · ${cart[it.id]}` : ""}
              </button>
            ))}
          </div>
        )}
        <div>
          <h3 className="text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{item.name}</h3>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-brand-600 dark:text-brand-400 tabular-nums">{fmtMoney(item.price)} <span className="text-sm font-medium text-gray-500 dark:text-zinc-400">ကျပ်</span></span>
            <span className="text-sm text-gray-500 dark:text-zinc-400">{item.stock >= UNLIMITED_STOCK ? "" : item.stock > 0 ? `ကျန် ${item.stock} ခု` : "ကုန်သွားပါပြီ"}</span>
          </div>
        </div>
        {item.description && <p className="whitespace-pre-line text-sm text-gray-600 dark:text-zinc-300">{item.description}</p>}
      </div>
    </Sheet>
  );
}

function Checkout({ slug, lines, total, onQty, onClose, onDone }: {
  slug: string; lines: { item: ShopItem; quantity: number }[]; total: bigint;
  onQty: (item: ShopItem, n: number) => void; onClose: () => void; onDone: (r: DoneOrder) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const sending = useRef(false);

  const count = lines.reduce((n, l) => n + l.quantity, 0);

  function validate(): Record<string, string> {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "နာမည် ထည့်ပါ";
    const digits = phone.replace(/\D/g, "");
    if (!phone.trim()) errs.phone = "ဖုန်းနံပါတ် ထည့်ပါ";
    else if (!/^\+?[0-9\s-]+$/.test(phone.trim()) || digits.length < 7 || digits.length > 15) {
      errs.phone = "ဖုန်းနံပါတ် မှန်မှန် ထည့်ပါ (ဥပမာ 09xxxxxxxxx)";
    }
    if (!address.trim()) errs.address = "ပို့ရမည့် လိပ်စာ ထည့်ပါ (ဆိုင်လာယူမည်ဆိုလျှင် “ဆိုင်လာယူမည်” ဟု ရေးပါ)";
    return errs;
  }
  const errors = validate();
  const errorList = Object.entries(errors);
  const showError = (key: string) => (attempted || touched[key]) && errors[key];
  const blur = (key: string) => () => setTouched((t) => ({ ...t, [key]: true }));
  const focusField = (key: string) => document.getElementById(`checkout-${key}`)?.focus();

  async function send() {
    if (sending.current) return;
    setError("");
    setAttempted(true);
    if (lines.length === 0) return setError("ခြင်းထဲမှာ ပစ္စည်း မရှိပါ");
    if (errorList.length > 0) { focusField(errorList[0][0]); return; }
    sending.current = true;
    setBusy(true);
    try {
      const res = await fetch(`/api/public/shop/${encodeURIComponent(slug)}/order`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerName: name, customerPhone: phone, address, note, website,
          lines: lines.map((l) => ({ itemId: l.item.id, quantity: l.quantity })),
        }),
      });
      const data = await res.json().catch(() => null) as { ok?: boolean; error?: string; orderNo?: string; total?: string } | null;
      if (!res.ok || !data?.ok || !data.orderNo) throw new Error(data?.error ?? "မှာယူ၍ မရပါ။ ပြန်စမ်းကြည့်ပါ");
      onDone({
        orderNo: data.orderNo,
        total: data.total ?? total.toString(),
        lines: lines.map((l) => ({ name: l.item.name, quantity: l.quantity, price: l.item.price })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "မှာယူ၍ မရပါ");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const textField = (
    key: "name" | "phone" | "address" | "note", label: string, required: boolean,
    control: React.ReactNode,
  ) => (
    <div>
      <label htmlFor={`checkout-${key}`} className="mb-1 block text-sm font-semibold">
        {label}{required && <span className="text-red-600 dark:text-red-400"> *</span>}
      </label>
      {control}
      {showError(key) && <p id={`checkout-${key}-error`} className="mt-1 text-sm text-red-700 dark:text-red-300">{errors[key]}</p>}
    </div>
  );
  const fieldProps = (key: "name" | "phone" | "address") => ({
    id: `checkout-${key}`,
    disabled: busy,
    onBlur: blur(key),
    "aria-invalid": Boolean(showError(key)),
    "aria-describedby": showError(key) ? `checkout-${key}-error` : undefined,
  });

  return (
    <Sheet
      title="ခြင်းတောင်း · မှာယူရန်"
      onClose={() => { if (!busy) onClose(); }}
      footer={lines.length > 0 ? (
        <button type="button" disabled={busy} onClick={send} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-brand-600 text-base font-semibold text-white disabled:bg-brand-300 dark:disabled:bg-brand-500/40">
          {busy
            ? <><Loader2 size={18} className="animate-spin" />မှာယူမှု ပို့နေသည်…</>
            : `မှာယူမည် · ${fmtMoney(total.toString())} ကျပ်`}
        </button>
      ) : undefined}
    >
      <div className="space-y-4 p-4">
        {lines.length === 0 ? (
          <div className="py-10 text-center">
            <ShoppingBag size={40} className="mx-auto text-brand-600/60" />
            <p className="mt-3 font-bold">ခြင်းထဲမှာ ပစ္စည်း မရှိပါ</p>
            <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">ကြိုက်တဲ့ ပစ္စည်းကို ခြင်းထဲ ထည့်ပြီး မှာယူလိုက်ပါ။</p>
            <button type="button" onClick={onClose} className="mt-4 min-h-11 rounded-full bg-brand-600 px-5 font-semibold text-white">ဆက်ဝယ်မည်</button>
          </div>
        ) : (
          <>
            <section aria-label="ခြင်းထဲက ပစ္စည်းများ">
              <h3 className="mb-2 text-sm font-bold">ခြင်းထဲက ပစ္စည်းများ ({count} ခု)</h3>
              <div className="divide-y divide-[#EEF2EC] dark:divide-night-800 rounded-[20px] ring-1 ring-[#DCE3D8] dark:ring-night-750">
                {lines.map(({ item, quantity }) => (
                  <div key={item.id} className="space-y-2 p-3">
                    <div className="flex items-start gap-3">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#F4F6F0] dark:bg-night-800">
                        {item.images[0]
                          // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
                          ? <img src={imageUrl(item.images[0], 200)} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                          : <ShoppingBag size={22} className="text-brand-600/50" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{item.name}</div>
                        <div className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400 tabular-nums">{fmtMoney(item.price)} ကျပ် / ခု</div>
                      </div>
                      <button type="button" disabled={busy} onClick={() => onQty(item, 0)} aria-label={`${item.name} ခြင်းမှ ဖယ်မည်`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-red-600 hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-500/10">
                        <Trash2 size={18} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="w-32 shrink-0"><Stepper value={quantity} max={item.stock} onChange={(n) => { if (!busy) onQty(item, n); }} /></div>
                      <span className="font-bold tabular-nums">{fmtMoney((BigInt(item.price) * BigInt(quantity)).toString())} ကျပ်</span>
                    </div>
                  </div>
                ))}
              </div>
              <dl className="mt-3 space-y-1.5 rounded-[20px] bg-[#F4F6F0] dark:bg-night-800/60 p-3 text-sm">
                <div className="flex justify-between gap-3"><dt>ပစ္စည်း စုစုပေါင်း</dt><dd className="tabular-nums">{fmtMoney(total.toString())} ကျပ်</dd></div>
                <div className="flex justify-between gap-3 text-gray-500 dark:text-zinc-400"><dt>ပို့ဆောင်ခ</dt><dd className="text-right">ဆိုင်မှ အတည်ပြုချိန်တွင် ပြောပါမည်</dd></div>
                <div className="flex justify-between gap-3 border-t border-[#DCE3D8] dark:border-night-750 pt-2 text-base font-bold"><dt>စုစုပေါင်း</dt><dd className="tabular-nums text-brand-600 dark:text-brand-400">{fmtMoney(total.toString())} ကျပ်</dd></div>
              </dl>
            </section>

            <section aria-label="ပို့ဆောင်ရန် အချက်အလက်" className="space-y-3">
              <h3 className="text-sm font-bold">ပို့ဆောင်ရန် အချက်အလက်</h3>
              {attempted && errorList.length > 0 && (
                <div role="alert" className="rounded-2xl bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
                  <p className="font-semibold">မှာယူရန် အောက်ပါတို့ကို ပြင်ပေးပါ</p>
                  <ul className="mt-1">
                    {errorList.map(([key, message]) => (
                      <li key={key}>
                        <button type="button" onClick={() => focusField(key)} className="flex min-h-11 items-center text-left underline underline-offset-2">{message}</button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {textField("name", "နာမည်", true,
                <input {...fieldProps("name")} value={name} onChange={(e) => setName(e.target.value)} placeholder="နာမည်" autoComplete="name" className={cn(field, showError("name") && fieldError)} />)}
              {textField("phone", "ဖုန်းနံပါတ်", true,
                <input {...fieldProps("phone")} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09xxxxxxxxx" inputMode="tel" autoComplete="tel" className={cn(field, showError("phone") && fieldError)} />)}
              {textField("address", "ပို့ရမည့် လိပ်စာ", true,
                <textarea {...fieldProps("address")} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="မြို့၊ ရပ်ကွက်၊ လမ်း၊ အိမ်နံပါတ် (ဆိုင်လာယူမည်ဆိုလျှင် “ဆိုင်လာယူမည်” ဟု ရေးပါ)" rows={2} autoComplete="street-address" className={cn(field, "rounded-[20px]", showError("address") && fieldError)} />)}
              {textField("note", "မှတ်ချက်", false,
                <input id="checkout-note" disabled={busy} value={note} onChange={(e) => setNote(e.target.value)} placeholder="အရောင်၊ အချိန် စသည် (မထည့်လည်းရ)" className={field} />)}
              {/* Left empty by people; bots fill it. */}
              <input value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" />
            </section>

            {error && <p role="alert" className="rounded-2xl bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
            <p className="text-center text-xs text-gray-500 dark:text-zinc-400">ဆိုင်မှ ဖုန်းဆက်ပြီး အတည်ပြုမှသာ ငွေချေရပါမည်</p>
          </>
        )}
      </div>
    </Sheet>
  );
}
