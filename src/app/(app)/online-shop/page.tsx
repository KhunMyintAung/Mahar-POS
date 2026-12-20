"use client";

import { UNLIMITED_STOCK } from "@/lib/unlimitedStock";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, CheckCircle2, Copy, ExternalLink, ImagePlus, MapPin, Phone, Search, ShoppingCart, Star, Trash2, X } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { resizeImage } from "@/lib/imageResize";
import { Button, Card, Empty, Input, Spinner, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { PageActions, PageHeader } from "@/components/PageHeader";
import { Pager, usePaged } from "@/components/Pager";
import { matchesWords } from "@/lib/searchWords";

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
  description: string; category: string; stock: number; images: string[];
}
interface ShopSettings {
  slug: string; suggestedSlug: string; shopPhone: string;
  enabled: boolean; intro: string; delivery: string; payment: string; phone: string;
  mapUrl: string; links: Record<LinkKind, string>; gameTopupUrl: string;
  hasLocation: boolean; hasAddress: boolean; cover: string;
}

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

const imageUrl = (id: string) => `/api/public/item-image/${id}`;
const field = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 sm:text-sm";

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

  const loadSettings = useCallback(() => {
    setCfgError("");
    api<ShopSettings>("/api/v1/online-shop/settings")
      .then((c) => { setSaved(c); setCfg(c.slug ? c : { ...c, slug: c.suggestedSlug }); })
      // Toast မပြပါ — အော်ဒါသာ ကြည့်ခွင့်ရှိသူ (item.view မရှိ) အတွက် အနှောင့်အယှက် မဖြစ်စေရန်။
      // အမှားကို ဆက်တင် tab ဖွင့်မှသာ ပြသည်။
      .catch((e) => { setCfgError(e instanceof Error ? e.message : "ဖတ်၍ မရပါ"); });
  }, []);
  useEffect(loadSettings, [loadSettings]);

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
            className={cn("min-h-9 min-w-0 flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium sm:px-3 sm:text-sm", tab === key ? "bg-white text-brand-700 shadow dark:bg-night-700 dark:text-brand-300" : "text-gray-600 dark:text-zinc-300")}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "orders" && <OrdersTab onGoSettings={() => setTab("settings")} />}
      {tab === "products" && <ProductsTab />}
      {tab === "settings" && (
        cfg && saved
          ? <SettingsTab cfg={cfg} setCfg={setCfg} saved={saved} setSaved={setSaved} dirty={dirty} onGoProducts={() => setTab("products")} />
          : cfgError
            ? <Empty message={`ဆိုင် ဆက်တင် ဖတ်၍ မရပါ — ${cfgError}`} actionLabel="ထပ်စမ်းမည်" onAction={loadSettings} />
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

function OrdersTab({ onGoSettings }: { onGoSettings: () => void }) {
  const cur = useCurrency();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<"" | Order["status"]>("NEW");
  const [busy, setBusy] = useState<string | null>(null);
  const { push } = useToast();
  const { me, hasPerm } = useAuth();
  const router = useRouter();
  const pageSize = usePageSize();
  const paged = usePaged(orders ?? [], [filter, pageSize], pageSize);

  const load = useCallback(() => {
    api<{ orders: Order[]; counts: Record<string, number> }>(`/api/v1/online-shop/orders${filter ? `?status=${filter}` : ""}`)
      .then((d) => { setOrders(d.orders); setCounts(d.counts); })
      .catch((e) => push(e.message, "error"));
  }, [filter, push]);
  useEffect(load, [load]);

  async function setStatus(order: Order, status: Order["status"]) {
    setBusy(order.id);
    try {
      await api(`/api/v1/online-shop/orders/${order.id}`, { method: "PATCH", body: { status } });
      push(status === "CANCELLED" ? `${order.orderNo} ပယ်ဖျက်ပြီး` : `${order.orderNo} အတည်ပြုပြီး`);
      load();
    } catch (e) {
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

  const chips: ["" | Order["status"], string][] = [["NEW", "အသစ်"], ["CONFIRMED", "အတည်ပြုပြီး"], ["COMPLETED", "ပြီးစီးပြီး"], ["CANCELLED", "ပယ်ဖျက်ပြီး"], ["", "အားလုံး"]];
  const canAct = hasPerm("sale.create");

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        {chips.map(([key, label]) => (
          <button
            key={label}
            type="button"
            onClick={() => setFilter(key)}
            className={cn("flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] font-medium sm:text-sm", filter === key ? "border-brand-600 bg-brand-600 text-white" : "border-gray-200 bg-white text-gray-700 dark:border-night-750 dark:bg-night-850 dark:text-zinc-200")}
          >
            {label}
            {key && counts[key] ? <span className={cn("rounded-full px-1.5 text-xs leading-tight tabular-nums", filter === key ? "bg-white/25" : "bg-gray-100 dark:bg-night-800")}>{counts[key]}</span> : null}
          </button>
        ))}
      </div>

      {!orders ? <Spinner /> : orders.length === 0 ? (
        filter === "NEW"
          ? <Empty message="အော်ဒါအသစ် မရှိသေးပါ။ ဝယ်သူများ ဆိုင် စာမျက်နှာမှ ပို့သော အော်ဒါများ ဒီမှာ ပေါ်လာမည်။ ဆိုင် ဖွင့်ထားပြီး ပစ္စည်း ပြထားမှ အော်ဒါ ရမည်။" actionLabel="ဆိုင် ဆက်တင် စစ်မည်" onAction={onGoSettings} />
          : <Empty message="ဒီအမျိုးအစားတွင် အော်ဒါ မရှိပါ" />
      ) : (
        <>
          <div className="grid gap-2.5 md:grid-cols-2">
            {paged.rows.map((o) => (
              <Card key={o.id} className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-sm font-semibold">{o.orderNo}</div>
                    <div className="text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(o.createdAt)}</div>
                  </div>
                  <span className={cn("shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-tight [word-break:keep-all]", STATUS[o.status].tone)}>{STATUS[o.status].label}</span>
                </div>
                <div className="space-y-0.5 text-sm">
                  <div className="break-words font-medium leading-snug">{o.customerName}</div>
                  <a href={`tel:${o.customerPhone.replace(/[^\d+]/g, "")}`} className="flex min-h-9 w-fit max-w-full items-center gap-1.5 tabular-nums text-brand-600 dark:text-brand-300"><Phone size={14} className="shrink-0" /><span className="truncate">{o.customerPhone}</span></a>
                  {o.address && <div className="flex items-start gap-1.5 text-gray-600 dark:text-zinc-300"><MapPin size={14} className="mt-0.5 shrink-0" /><span className="[overflow-wrap:anywhere]">{o.address}</span></div>}
                  {o.note && <div className="rounded-md bg-gray-50 px-2 py-1 text-xs text-gray-600 dark:bg-night-800 dark:text-zinc-300">{o.note}</div>}
                </div>
                <div className="divide-y divide-gray-100 rounded-lg border border-gray-100 text-sm dark:divide-night-750 dark:border-night-750">
                  {o.lines.map((l) => (
                    <div key={l.id} className="flex items-center gap-2 px-2.5 py-1.5">
                      <span className="min-w-0 flex-1 truncate">{l.name}</span>
                      <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">× {l.quantity}</span>
                      <b className="shrink-0 text-right tabular-nums">{fmtMoney(BigInt(l.unitPrice) * BigInt(l.quantity))}</b>
                    </div>
                  ))}
                  <div className="flex justify-between px-2.5 py-1.5 font-semibold"><span>စုစုပေါင်း</span><span className="tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(o.total, cur)}</span></div>
                </div>
                {canAct && (o.status === "NEW" || o.status === "CONFIRMED") && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => ringUp(o)}><ShoppingCart size={14} className="mr-1 inline" />POS တွင် ရောင်းမည်</Button>
                    {o.status === "NEW" && <Button size="sm" variant="secondary" disabled={busy === o.id} onClick={() => setStatus(o, "CONFIRMED")}><Check size={14} className="mr-1 inline" />အတည်ပြုမည်</Button>}
                    <Button size="sm" variant="ghost" disabled={busy === o.id} onClick={() => window.confirm(`${o.orderNo} ကို ပယ်ဖျက်မလား?`) && setStatus(o, "CANCELLED")}><X size={14} className="mr-1 inline" />ပယ်ဖျက်မည်</Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
          <Pager paged={paged} />
        </>
      )}
    </div>
  );
}

/* ---------------- ပစ္စည်းများ ---------------- */

function ProductsTab() {
  const [items, setItems] = useState<Product[] | null>(null);
  const [q, setQ] = useState("");
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { push } = useToast();
  const { hasPerm } = useAuth();
  const canEdit = hasPerm("item.manage");
  const pageSize = usePageSize();

  const load = useCallback(() => {
    api<{ items: Product[] }>("/api/v1/online-shop/products").then((d) => setItems(d.items)).catch((e) => push(e.message, "error"));
  }, [push]);
  useEffect(load, [load]);

  const patchLocal = (id: string, patch: Partial<Product>) => setItems((list) => list?.map((i) => (i.id === id ? { ...i, ...patch } : i)) ?? list);

  async function toggle(item: Product) {
    const next = !item.onlineVisible;
    patchLocal(item.id, { onlineVisible: next });
    try {
      await api(`/api/v1/online-shop/products/${item.id}`, { method: "PATCH", body: { onlineVisible: next } });
    } catch (e) {
      patchLocal(item.id, { onlineVisible: !next });
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    }
  }

  const needle = q.trim().toLowerCase();
  const shown = (items ?? []).filter((i) => (!onlyOnline || i.onlineVisible) && (!needle || matchesWords(needle, i.name, i.sku, i.category)));
  const paged = usePaged(shown, [q, onlyOnline, pageSize], pageSize);

  if (!items) return <Spinner />;
  const onlineCount = items.filter((i) => i.onlineVisible).length;
  const noPhotoCount = items.filter((i) => i.onlineVisible && i.images.length === 0).length;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ပစ္စည်း ရှာရန်" className={cn(field, "min-h-9 py-1.5 pl-9")} />
        </label>
        <button
          type="button"
          onClick={() => setOnlyOnline((v) => !v)}
          className={cn("min-h-9 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium tabular-nums sm:text-sm", onlyOnline ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 bg-white text-gray-700 dark:border-night-750 dark:bg-night-850 dark:text-zinc-200")}
        >
          ပြထားသည်များ ({onlineCount})
        </button>
      </div>
      <p className="text-xs text-gray-500 dark:text-zinc-400">
        ဝယ်သူ မြင်ပြီး မှာနိုင်သော ပစ္စည်းများကို ဖွင့်ပါ။ ပြထားသည် <b className="tabular-nums">{onlineCount}</b> / စုစုပေါင်း <b className="tabular-nums">{items.length}</b> ခု။
        {noPhotoCount > 0 && <span className="text-amber-700 dark:text-amber-400"> ဓာတ်ပုံ မရှိသော ပြထားပစ္စည်း {noPhotoCount} ခု ရှိသည် — ဓာတ်ပုံ ထည့်လျှင် ပိုရောင်းရမည်။</span>}
      </p>

      {shown.length === 0 ? (
        items.length === 0
          ? <Empty message="ပစ္စည်း မရှိသေးပါ။ ပစ္စည်းများ စာမျက်နှာတွင် အရင် ထည့်ပါ။" />
          : onlyOnline && onlineCount === 0
            ? <Empty message="Online တွင် ပြထားသော ပစ္စည်း မရှိသေးပါ။ အားလုံး ပြပြီး ဖွင့်လိုသော ပစ္စည်းကို ဖွင့်ပါ။" actionLabel="အားလုံး ပြမည်" onAction={() => setOnlyOnline(false)} />
            : <Empty message="ရှာသည်နှင့် ကိုက်သော ပစ္စည်း မရှိပါ" actionLabel="ရှာထားသည် ဖျက်မည်" onAction={() => setQ("")} />
      ) : (
        <>
          <div className="space-y-2">
            {paged.rows.map((item) => (
              <Card key={item.id} className="space-y-2.5 p-2.5 sm:p-3">
                <div className="flex items-center gap-2.5">
                  <button type="button" onClick={() => setOpen(open === item.id ? null : item.id)} className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-gray-100 dark:bg-night-800 sm:h-14 sm:w-14" aria-label={`${item.name} ဓာတ်ပုံများ`}>
                    {item.images[0]
                      // eslint-disable-next-line @next/next/no-img-element -- served by our own route; nothing for next/image to optimise
                      ? <img src={imageUrl(item.images[0])} alt="" className="h-full w-full object-cover" />
                      : <ImagePlus size={20} className="m-auto text-gray-400" />}
                  </button>
                  <button type="button" onClick={() => setOpen(open === item.id ? null : item.id)} className="min-h-9 min-w-0 flex-1 text-left">
                    <div className="truncate text-sm font-medium">{item.name}</div>
                    <div className="truncate text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtMoney(item.price)} MMK · {item.stock >= UNLIMITED_STOCK ? "အကန့်အသတ်မရှိ" : `လက်ကျန် ${item.stock}`} · ဓာတ်ပုံ {item.images.length} ပုံ</div>
                  </button>
                  <label className="flex min-h-9 shrink-0 cursor-pointer items-center gap-2 px-1 text-xs font-medium text-gray-600 dark:text-zinc-300" title={item.onlineVisible ? "Online တွင် ပြထားသည်" : "Online တွင် မပြပါ"}>
                    <span className="hidden sm:inline">{item.onlineVisible ? "ပြထားသည်" : "မပြပါ"}</span>
                    <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition", item.onlineVisible ? "bg-brand-600" : "bg-gray-300 dark:bg-night-700")}>
                      <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition", item.onlineVisible ? "left-5" : "left-0.5")} />
                    </span>
                    <input type="checkbox" className="sr-only" aria-label={`${item.name} ကို Online တွင် ပြရန်`} checked={item.onlineVisible} disabled={!canEdit} onChange={() => toggle(item)} />
                  </label>
                </div>
                {open === item.id && <ProductEditor item={item} canEdit={canEdit} onChange={(patch) => patchLocal(item.id, patch)} />}
              </Card>
            ))}
          </div>
          <Pager paged={paged} />
        </>
      )}
    </div>
  );
}

function ProductEditor({ item, canEdit, onChange }: { item: Product; canEdit: boolean; onChange: (patch: Partial<Product>) => void }) {
  const [uploading, setUploading] = useState(false);
  const [description, setDescription] = useState(item.description);
  const fileRef = useRef<HTMLInputElement>(null);
  const { push } = useToast();
  const { phoneShop } = useAuth();

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    let images = item.images;
    try {
      for (const file of [...files].slice(0, 4 - images.length)) {
        const dataUrl = await resizeImage(file);
        const created = await api<{ id: string }>(`/api/v1/online-shop/products/${item.id}`, { method: "POST", body: { dataUrl } });
        images = [...images, created.id];
        onChange({ images });
      }
    } catch (e) {
      push(e instanceof Error ? e.message : "ဓာတ်ပုံ တင်၍ မရပါ", "error");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(id: string) {
    if (!window.confirm("ဒီဓာတ်ပုံကို ဖျက်မလား?")) return;
    try {
      await api(`/api/v1/online-shop/images/${id}`, { method: "DELETE" });
      onChange({ images: item.images.filter((x) => x !== id) });
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    }
  }

  async function makeFirst(id: string) {
    try {
      await api(`/api/v1/online-shop/images/${id}`, { method: "PATCH", body: { first: true } });
      onChange({ images: [id, ...item.images.filter((x) => x !== id)] });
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
    <div className="space-y-2.5 border-t border-gray-100 pt-2.5 dark:border-night-750">
      <div className="grid grid-cols-4 gap-2">
        {item.images.map((id, i) => (
          <div key={id} className="group relative aspect-square overflow-hidden rounded-lg bg-gray-100 dark:bg-night-800">
            {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route */}
            <img src={imageUrl(id)} alt="" className="h-full w-full object-cover" />
            {i === 0 && <span className="absolute left-1 top-1 whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium leading-tight text-white">ပင်မပုံ</span>}
            {canEdit && (
              <div className="absolute inset-x-0 bottom-0 flex justify-end gap-1 bg-gradient-to-t from-black/60 p-1">
                {i > 0 && <button type="button" onClick={() => makeFirst(id)} className="flex min-h-9 min-w-9 items-center justify-center rounded bg-white/90 text-gray-700" title="ပင်မပုံ လုပ်မည်" aria-label="ပင်မပုံ လုပ်မည်"><Star size={15} /></button>}
                <button type="button" onClick={() => remove(id)} className="flex min-h-9 min-w-9 items-center justify-center rounded bg-white/90 text-red-600" title="ဓာတ်ပုံ ဖျက်မည်" aria-label="ဓာတ်ပုံ ဖျက်မည်"><Trash2 size={15} /></button>
              </div>
            )}
          </div>
        ))}
        {canEdit && item.images.length < 4 && (
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 text-xs text-gray-500 dark:text-zinc-400 hover:border-brand-400 hover:text-brand-600 dark:hover:text-brand-300 dark:border-night-750"
          >
            {uploading ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-brand-600 dark:border-night-700 dark:border-t-brand-400" /> : <Camera size={20} />}
            {uploading ? "တင်နေသည်…" : "ဓာတ်ပုံ ထည့်မည်"}
          </button>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
      <p className="text-xs text-gray-500 dark:text-zinc-400">ဓာတ်ပုံ ၄ ပုံအထိ ရသည်။ ပထမပုံက ဆိုင် စာမျက်နှာတွင် ပင်မပုံ ဖြစ်သည်။ တင်မီ အရွယ်အစား လျှော့ပေးသည်။</p>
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
