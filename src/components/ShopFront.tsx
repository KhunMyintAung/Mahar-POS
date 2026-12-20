"use client";

import { UNLIMITED_STOCK } from "@/lib/unlimitedStock";
import { useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Gamepad2, MapPin, Minus, Navigation, Phone, Plus, Search, ShieldCheck, ShoppingBag, Truck, Wallet, X } from "lucide-react";
import { fmtMoney } from "@/lib/format";
import { cn } from "@/components/ui";
import { groupByModel, priceSpan, variantLabel, type ModelGroup } from "@/lib/variants";
import { matchesWords } from "@/lib/searchWords";

/** The customer's side of the Online Shop: the shop's items as cards with photos, price and
 *  stock; a cart; and a short form (name, phone, address) that sends the order. Written in
 *  Myanmar first, for the shop's own customers. */

interface ShopItem {
  id: string; name: string; description: string; category: string; price: string; stock: number; images: string[]; model: string; variant: string;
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

const imageUrl = (id: string) => `/api/public/item-image/${id}`;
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
const field = "min-h-11 w-full rounded-full border border-[#DCE3D8] dark:border-night-700 bg-white dark:bg-night-800 px-4 py-2.5 text-base text-[#141613] dark:text-zinc-100 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

export function ShopFront({ slug, shop, items }: { slug: string; shop: ShopInfo; items: ShopItem[] }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [viewing, setViewing] = useState<ModelGroup<ShopItem> | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [done, setDone] = useState<{ orderNo: string; total: string } | null>(null);

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const categories = useMemo(() => [...new Set(items.map((i) => i.category).filter(Boolean))].sort(), [items]);
  const needle = q.trim().toLowerCase();
  const shown = items.filter((i) => (!category || i.category === category) && (!needle || matchesWords(needle, i.name)));
  const lines = Object.entries(cart).flatMap(([id, quantity]) => { const item = byId.get(id); return item && quantity > 0 ? [{ item, quantity }] : []; });
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const total = lines.reduce((t, l) => t + BigInt(l.item.price) * BigInt(l.quantity), 0n);

  const featured = items.find((i) => i.stock > 0 && i.images.length) ?? items.find((i) => i.stock > 0);
  const catStats = categories.map((c) => {
    const list = items.filter((i) => i.category === c);
    const low = list.length ? list.reduce((m, i) => (BigInt(i.price) < m ? BigInt(i.price) : m), BigInt(list[0].price)) : 0n;
    return { name: c, count: list.length, low, thumb: list.find((i) => i.images.length)?.images[0] };
  });

  const setQty = (item: ShopItem, quantity: number) =>
    setCart((c) => ({ ...c, [item.id]: Math.max(0, Math.min(item.stock, quantity)) }));

  if (done) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#EEF2EC] dark:bg-night-900 p-4">
        <div className="w-full max-w-sm space-y-4 rounded-[24px] border border-[#DCE3D8] bg-white dark:border-night-750 dark:bg-night-850 p-6 text-center shadow-[0_8px_32px_rgba(20,22,19,0.08)]">
          <CheckCircle2 size={56} className="mx-auto text-green-600 dark:text-emerald-400" />
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-zinc-100">မှာယူမှု လက်ခံရရှိပါပြီ</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">ဆိုင်မှ မကြာမီ ဖုန်းဆက်ပြီး အတည်ပြုပေးပါမည်</p>
          </div>
          <div className="rounded-2xl bg-[#F4F6F0] dark:bg-night-800/60 p-3">
            <div className="text-xs text-gray-500 dark:text-zinc-400">Order No.</div>
            <div className="font-mono text-2xl font-bold text-gray-900 dark:text-zinc-100">{done.orderNo}</div>
            <div className="mt-1 text-lg font-semibold text-brand-600 dark:text-brand-400">{fmtMoney(done.total)} ကျပ်</div>
          </div>
          {shop.phone && <a href={`tel:${shop.phone.replace(/[^\d+]/g, "")}`} className="flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#DCE3D8] dark:border-night-700 font-medium text-gray-700 dark:text-zinc-200"><Phone size={16} />{shop.phone}</a>}
          <button type="button" onClick={() => { setDone(null); setCart({}); }} className="min-h-11 w-full rounded-full bg-brand-600 font-semibold text-white">ဆက်ဝယ်မည်</button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-[#EEF2EC] pb-28 text-[#141613] dark:bg-night-900 dark:text-zinc-100">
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
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ပစ္စည်း ရှာရန်…" className="min-h-11 w-full rounded-full border border-[#DCE3D8] bg-[#F4F6F0] pl-10 pr-3 text-base outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800" />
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
          </div>
          <dl className="mt-7 grid max-w-md grid-cols-3 gap-3 text-center sm:text-left">
            <div><dt className="text-xs text-[#6B7168] dark:text-zinc-400">ပစ္စည်း</dt><dd className="text-xl font-extrabold tabular-nums">{items.length}</dd></div>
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
                <button type="button" onClick={() => setQty(featured, (cart[featured.id] ?? 0) + 1)} className="min-h-11 rounded-full bg-white px-5 font-bold text-[#141613]">ဝယ်မည်</button>
              </div>
            </div>
            {featured.images[0] && (
              // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
              <img src={imageUrl(featured.images[0])} alt={featured.name} className="h-36 w-full rounded-[18px] object-cover sm:h-44 sm:w-56" />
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
          <div className="grid gap-3 sm:grid-cols-2">
            {catStats.map((c) => {
              const open = category === c.name;
              return (
                <div key={c.name} className={cn(card, open && "ring-2 ring-brand-500/40")}>
                  <button type="button" onClick={() => setCategory(open ? "" : c.name)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-3 p-3 text-left">
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#F4F6F0] dark:bg-night-800">
                      {c.thumb
                        // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
                        ? <img src={imageUrl(c.thumb)} alt="" loading="lazy" className="h-full w-full object-cover" />
                        : <ShoppingBag size={24} className="text-brand-600" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{c.name}</span>
                      <span className="block text-xs text-[#6B7168] dark:text-zinc-400">ပစ္စည်း {c.count} မျိုး</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[11px] text-[#6B7168] dark:text-zinc-400">စတင်ဈေး</span>
                      <span className="block font-extrabold tabular-nums text-brand-700 dark:text-brand-300">{fmtMoney(c.low.toString())}</span>
                    </span>
                    <ChevronDown size={18} className={cn("shrink-0 text-[#6B7168] transition-transform", open && "rotate-180")} />
                  </button>
                  {open && <p className="border-t border-[#EEF2EC] px-4 py-2.5 text-sm text-[#6B7168] dark:border-night-800 dark:text-zinc-400">ဒီအမျိုးအစား ပစ္စည်း {c.count} မျိုး အောက်မှာ ပြထားပါသည်။</p>}
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {["", ...categories].map((c) => (
              <button key={c || "all"} type="button" onClick={() => setCategory(c)} className={cn("min-h-11 shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-semibold", category === c ? "border-brand-600 bg-brand-600 text-white" : "border-[#DCE3D8] bg-white text-[#141613] dark:border-night-750 dark:bg-night-850 dark:text-zinc-100")}>{c || "အားလုံး"}</button>
            ))}
          </div>
        </section>
      )}

      {/* Products */}
      <section id="products" className="mx-auto max-w-6xl scroll-mt-24 px-4">
        <h2 className="mb-3 text-2xl font-extrabold">{category || "ပစ္စည်းများ"}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {groupByModel(shown).map((g) => {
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
                  ? <img src={imageUrl(cover)} alt={g.model} loading="lazy" className="h-full w-full object-cover" />
                  : <ShoppingBag size={32} className="absolute inset-0 m-auto text-brand-600/50" />}
                <span className={cn("absolute left-2 top-2 rounded-full px-2.5 py-1 text-[11px] font-bold", out ? "bg-[#141613]/85 text-white" : "bg-white/95 text-brand-700")}>{out ? "ကုန်သွားပါပြီ" : "ရနိုင်သည်"}</span>
                {many && <span className="absolute bottom-2 left-2 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#141613]">{g.items.length} မျိုး</span>}
              </button>
              <div className="flex flex-1 flex-col gap-1.5 px-1.5 pb-1.5 pt-2.5">
                <button type="button" onClick={() => setViewing(g)} className="line-clamp-2 min-h-[2.5rem] text-left text-sm font-bold leading-tight [overflow-wrap:anywhere]">{g.model}</button>
                <div className="flex items-baseline justify-between gap-1">
                  <span className="text-base font-extrabold text-[#141613] tabular-nums dark:text-zinc-100">{low === high ? fmtMoney(low.toString()) : `${fmtMoney(low.toString())}+`} <span className="text-xs font-medium text-[#6B7168] dark:text-zinc-400">ကျပ်</span></span>
                  <span className={cn("shrink-0 text-[11px]", stock <= 2 ? "font-semibold text-amber-600 dark:text-amber-400" : "text-[#6B7168] dark:text-zinc-400")}>{out || stock >= UNLIMITED_STOCK ? "" : `ကျန် ${stock}`}</span>
                </div>
                <div className="mt-auto pt-1">
                  {many ? (
                    <button type="button" disabled={out} onClick={() => setViewing(g)} className="flex min-h-11 w-full items-center justify-center gap-1 rounded-full bg-brand-600 text-sm font-bold text-white disabled:bg-[#DCE3D8] disabled:text-[#6B7168] dark:disabled:bg-night-700">
                      {inCart > 0 ? `ခြင်းထဲ ${inCart} · ရွေးမည်` : "အမျိုးအစား ရွေးမည်"}
                    </button>
                  ) : inCart > 0 ? (
                    <Stepper value={inCart} max={item.stock} onChange={(n) => setQty(item, n)} />
                  ) : (
                    <button type="button" disabled={out} onClick={() => setQty(item, 1)} className="flex min-h-11 w-full items-center justify-center gap-1 rounded-full bg-brand-600 text-sm font-bold text-white disabled:bg-[#DCE3D8] disabled:text-[#6B7168] dark:disabled:bg-night-700">
                      <Plus size={16} />ခြင်းထဲထည့်
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {shown.length === 0 && <p className={cn(card, "col-span-full px-4 py-16 text-center text-sm text-[#6B7168] dark:text-zinc-400")}>{items.length ? "ရှာသည့် ပစ္စည်း မတွေ့ပါ" : "ပစ္စည်းများ မကြာမီ တင်ပေးပါမည်"}</p>}
        </div>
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
            <span className="min-w-0 flex-1 text-left text-lg font-bold tabular-nums">{fmtMoney(total.toString())} ကျပ်</span>
            <span className="rounded-full bg-white px-4 py-2 text-brand-700 text-sm font-semibold">မှာယူမည်</span>
          </button>
        </div>
      )}

      {viewing && <ItemSheet group={viewing} cart={cart} onQty={setQty} onClose={() => setViewing(null)} />}
      {checkout && (
        <Checkout
          slug={slug}
          lines={lines}
          total={total}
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
      <span className="flex-1 text-center font-semibold tabular-nums text-brand-700 dark:text-brand-300">{value}</span>
      <button type="button" disabled={value >= max} onClick={() => onChange(value + 1)} className="flex h-11 w-11 items-center justify-center text-brand-700 dark:text-brand-300 disabled:opacity-30" aria-label="One more"><Plus size={16} /></button>
    </div>
  );
}

/** A bottom sheet on a phone, a centred panel on a computer. */
function Sheet({ children, onClose, title }: { children: React.ReactNode; onClose: () => void; title: string }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[24px] bg-white dark:bg-night-850 sm:rounded-[24px]" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#EEF2EC] dark:border-night-750 bg-white dark:bg-night-850 px-4 py-3">
          <h2 className="truncate font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-gray-500 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-night-800" aria-label="Close"><X size={20} /></button>
        </div>
        {children}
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
    <Sheet title={group.model} onClose={onClose}>
      <div className="aspect-square bg-[#F4F6F0] dark:bg-night-800">
        {item.images[shown]
          // eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route
          ? <img src={imageUrl(item.images[shown])} alt={item.name} className="h-full w-full object-contain" />
          : <ShoppingBag size={48} className="m-auto h-full text-gray-300" />}
      </div>
      {item.images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto px-4 pt-3">
          {item.images.map((id, i) => (
            <button key={id} type="button" onClick={() => setShown(i)} className={cn("h-16 w-16 shrink-0 overflow-hidden rounded-2xl ring-2", i === shown ? "ring-brand-600" : "ring-transparent")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route */}
              <img src={imageUrl(id)} alt="" className="h-full w-full object-cover" />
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
        {item.stock > 0 && (inCart > 0
          ? <Stepper value={inCart} max={item.stock} onChange={(n) => onQty(item, n)} />
          : <button type="button" onClick={() => onQty(item, 1)} className="flex min-h-12 w-full items-center justify-center gap-1 rounded-full bg-brand-600 font-semibold text-white"><Plus size={18} />ခြင်းထဲထည့်</button>)}
      </div>
    </Sheet>
  );
}

function Checkout({ slug, lines, total, onQty, onClose, onDone }: {
  slug: string; lines: { item: ShopItem; quantity: number }[]; total: bigint;
  onQty: (item: ShopItem, n: number) => void; onClose: () => void; onDone: (r: { orderNo: string; total: string }) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    setError("");
    if (!name.trim()) return setError("နာမည် ထည့်ပါ");
    if (!/^[0-9+\-\s]{6,20}$/.test(phone.trim())) return setError("ဖုန်းနံပါတ် မှန်မှန် ထည့်ပါ");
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
      onDone({ orderNo: data.orderNo, total: data.total ?? total.toString() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "မှာယူ၍ မရပါ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="ခြင်းတောင်း" onClose={onClose}>
      <div className="space-y-4 p-4">
        <div className="divide-y divide-[#EEF2EC] dark:divide-night-800 rounded-[20px] ring-1 ring-[#DCE3D8] dark:ring-night-750">
          {lines.map(({ item, quantity }) => (
            <div key={item.id} className="flex items-center gap-3 p-2.5">
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-2xl bg-[#F4F6F0] dark:bg-night-800">
                {/* eslint-disable-next-line @next/next/no-img-element -- photos come from our own image route */}
                {item.images[0] && <img src={imageUrl(item.images[0])} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{item.name}</div>
                <div className="text-xs text-gray-500 dark:text-zinc-400 tabular-nums">{fmtMoney(item.price)} × {quantity}</div>
              </div>
              <div className="w-28 shrink-0"><Stepper value={quantity} max={item.stock} onChange={(n) => onQty(item, n)} /></div>
            </div>
          ))}
          <div className="flex justify-between p-3 text-base font-bold"><span>စုစုပေါင်း</span><span className="tabular-nums text-brand-600 dark:text-brand-400">{fmtMoney(total.toString())} ကျပ်</span></div>
        </div>

        <div className="space-y-2.5">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="နာမည် *" autoComplete="name" className={field} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="ဖုန်းနံပါတ် *" inputMode="tel" autoComplete="tel" className={field} />
          <textarea value={address} onChange={(e) => setAddress(e.target.value)} placeholder="ပို့ရမည့် လိပ်စာ (ဆိုင်လာယူမည်ဆိုလျှင် မထည့်လည်းရ)" rows={2} className={cn(field, "rounded-[20px]")} />
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="မှတ်ချက် (အရောင်၊ အချိန် စသည်)" className={field} />
          {/* Left empty by people; bots fill it. */}
          <input value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" />
        </div>
        {error && <p className="rounded-2xl bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
        <button type="button" disabled={busy || lines.length === 0} onClick={send} className="min-h-12 w-full rounded-full bg-brand-600 text-base font-semibold text-white disabled:bg-brand-300">
          {busy ? "ပို့နေသည်…" : `မှာယူမည် · ${fmtMoney(total.toString())} ကျပ်`}
        </button>
        <p className="text-center text-xs text-gray-500 dark:text-zinc-400">ဆိုင်မှ ဖုန်းဆက်ပြီး အတည်ပြုမှသာ ငွေချေရပါမည်</p>
      </div>
    </Sheet>
  );
}
