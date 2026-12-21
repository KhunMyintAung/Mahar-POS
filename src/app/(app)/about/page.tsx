"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { MaharLogo } from "@/components/MaharLogo";
import {
  BarChart3, BookOpen, Boxes, ExternalLink, Globe2, HeartHandshake, Languages, MessageCircle,
  MessageSquareHeart, Phone, QrCode, ReceiptText, Send, ShieldCheck, Smartphone, Star, Trophy, Users, Wallet, Wrench,
} from "lucide-react";
import { api } from "@/lib/client";
import { fmtDateTime } from "@/lib/format";
import { Button, cn, useToast } from "@/components/ui";
import type { Donation as GivenDonation } from "@/lib/community";
import { DEFAULT_ABOUT, externalUrl, telegramUrl } from "@/lib/about";
import { useAuth } from "@/components/AppShell";
import { CustomerLive } from "@/components/CustomerLive";

interface Donation {
  title: string;
  subtitle: string;
  name: string;
  payload: string;
}

function DonationCard({ item }: { item: Donation }) {
  const [qr, setQr] = useState("");

  useEffect(() => {
    let active = true;
    import("qrcode").then(({ default: QRCode }) => QRCode.toDataURL(item.payload, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 520,
      color: { dark: "#111827", light: "#ffffff" },
    })).then((url) => {
      if (active) setQr(url);
    }).catch(() => {
      if (active) setQr("");
    });
    return () => { active = false; };
  }, [item.payload]);

  return (
    <article className="overflow-hidden rounded-xl border border-gray-200 bg-gray-50 dark:border-night-750 dark:bg-night-900">
      <div className="relative grid aspect-square place-items-center bg-white p-3 dark:bg-gray-100">
        {qr ? (
          <Image src={qr} alt={`${item.title} QR code`} fill unoptimized className="object-contain p-3" />
        ) : (
          <div className="flex flex-col items-center gap-2 text-gray-400">
            <QrCode size={38} />
            <span className="text-xs font-medium">QR ဖန်တီးနေသည်</span>
          </div>
        )}
      </div>
      <div className="border-t border-gray-200 bg-white p-3 dark:border-night-750 dark:bg-night-850">
        <span className="text-xs font-semibold text-brand-700 dark:text-brand-300">{item.subtitle}</span>
        <h3 className="mt-0.5 text-sm font-bold leading-snug">{item.title}</h3>
        <p className="mt-1 break-all text-xs leading-relaxed text-gray-600 dark:text-zinc-300">{item.name}</p>
      </div>
    </article>
  );
}

interface ShownFeedback { id: string; shopName: string; userName: string; rating: number | null; message: string; createdAt: string }


/** The biggest donations so far, kept in the admin portal. */
function TopDonations({ list }: { list: GivenDonation[] }) {
  if (list.length === 0) return null;
  return (
    <div className="border-t border-gray-200 p-3 dark:border-night-750">
      <h3 className="flex items-center gap-2 text-sm font-bold"><Trophy size={16} className="text-amber-500" />အများဆုံး ပံ့ပိုးသူများ</h3>
      <p className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400">Mahar POS ကို ပံ့ပိုးပေးတဲ့အတွက် ကျေးဇူးတင်ပါတယ်။</p>
      <ol className="mt-2 divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-night-750 dark:border-night-750">
        {list.map((d, i) => (
          <li key={d.id} className={cn("flex items-center gap-2.5 px-3 py-1.5 text-sm", i === 0 && "bg-amber-50/70 dark:bg-amber-500/10")}>
            <span className="w-6 shrink-0 text-center text-xs font-semibold tabular-nums text-gray-400">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="break-words font-semibold">{d.name}</div>
              <div className="text-xs text-gray-500 dark:text-zinc-400">{[d.method, d.date && d.date.split("-").reverse().join(".")].filter(Boolean).join(" · ")}</div>
            </div>
            <b className="whitespace-nowrap tabular-nums text-brand-700 dark:text-brand-300">{`${d.amount.toLocaleString("en-US")} Ks`}</b>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** ဆိုင်တွေက ဘာပြောကြသလဲ about the app (the ones the admin picked), and a box to send your own. */
function UserFeedback({ list }: { list: ShownFeedback[] }) {
  const [rating, setRating] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const { push } = useToast();

  async function send() {
    setBusy(true);
    try {
      await api("/api/v1/community", { method: "POST", body: { rating, message } });
      setSent(true);
      setMessage("");
      setRating(null);
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-night-750 dark:bg-night-850">
      <header className="flex items-start justify-between gap-3 border-b border-gray-200 p-3 dark:border-night-750">
        <div><span className="text-xs font-bold text-brand-700 dark:text-brand-300">အသုံးပြုသူများ၏ အသံ</span>
          <h2 className="mt-0.5 text-base font-bold leading-snug">ဆိုင်တွေက ဘာပြောကြသလဲ</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">အဆင်ပြေတာ၊ ခက်တာ၊ နောက်ထပ် လိုချင်တာတွေ ပြောပြပေးပါ။</p></div>
        <MessageSquareHeart className="shrink-0 text-brand-700 dark:text-brand-300" size={24} />
      </header>
      <div className="grid gap-3 p-3 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-2">
          {list.length === 0 && <p className="text-sm text-gray-500 dark:text-zinc-400">အကြံပြုချက် မပြရသေးပါ။ ပထမဆုံး ပြောပြပေးပါ။</p>}
          {list.map((f) => (
            <article key={f.id} className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-night-750 dark:bg-night-900">
              <div className="flex flex-wrap items-center gap-x-2 text-sm">
                <b>{f.shopName}</b>
                <span className="text-xs text-gray-500 dark:text-zinc-400">{f.userName}</span>
                {f.rating && <span className="text-xs text-amber-500">{"★".repeat(f.rating)}<span className="text-gray-300 dark:text-zinc-600">{"★".repeat(5 - f.rating)}</span></span>}
                <span className="ml-auto whitespace-nowrap text-[11px] tabular-nums text-gray-400">{fmtDateTime(f.createdAt)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-zinc-300">{f.message}</p>
            </article>
          ))}
        </div>
        <div className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-night-750">
          <h3 className="text-sm font-semibold">အကြံပြုချက် ပို့မည်</h3>
          {sent ? (
            <div className="space-y-2">
              <p className="text-sm text-brand-700 dark:text-brand-300">ကျေးဇူးတင်ပါတယ်။ အကြံပြုချက် ရောက်ပါပြီ။</p>
              <Button size="sm" variant="secondary" onClick={() => setSent(false)}>နောက်တစ်ခု ပို့မည်</Button>
            </div>
          ) : (
            <>
              <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" aria-label={`${n} stars`} onClick={() => setRating(rating === n ? null : n)}
                    className={cn("flex min-h-9 min-w-9 items-center justify-center rounded-lg hover:bg-gray-50 dark:hover:bg-night-800", rating && n <= rating ? "text-amber-500" : "text-gray-300 dark:text-zinc-600")}>
                    <Star size={22} fill="currentColor" />
                  </button>
                ))}
              </div>
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} maxLength={1000}
                placeholder="အကြံပြုချက် ရေးပါ…"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 sm:text-sm" />
              <Button disabled={busy || message.trim().length < 3} onClick={send}>ပို့မည်</Button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export default function AboutPage() {
  // Fixed content, not a per-shop document. This page is about the product,
  // which is the same for every business — reading it from settings only invited each shop
  // to rewrite it, and left a page of fields to maintain for no one's benefit.
  const about = DEFAULT_ABOUT;
  const { playEdition } = useAuth();
  const [community, setCommunity] = useState<{ donations: GivenDonation[]; feedback: ShownFeedback[] }>({ donations: [], feedback: [] });
  useEffect(() => {
    api<{ donations: GivenDonation[]; feedback: ShownFeedback[] }>("/api/v1/community").then(setCommunity).catch(() => {});
  }, []);

  // Hidden in the Play edition, as before: a store build must not solicit payments.
  const donations = playEdition
    ? []
    : [
        { title: "For Local KBZ Pay", subtitle: "Myanmar local donation", name: about.kbzName, payload: about.kbzPayload },
        { title: "For Thailand PromptPay", subtitle: "Thai QR Payment", name: about.promptPayName, payload: about.promptPayPayload },
      ].filter((item) => item.payload);

  const links = [
    { icon: Phone, label: "Viber", value: about.viber, href: about.viberUrl, tint: "bg-violet-600" },
    { icon: Users, label: "Community", value: "Mahar POS Community", href: externalUrl(about.community), tint: "bg-brand-600" },
    { icon: Send, label: "တယ်လီဂရမ်", value: about.telegram, href: telegramUrl(about.telegram), tint: "bg-sky-600" },
    { icon: Globe2, label: "ဝဘ်ဆိုက်", value: "maharpos.shop", href: externalUrl(about.website), tint: "bg-emerald-600" },
    { icon: BookOpen, label: "Manual", value: "User manual · အသုံးပြုနည်း", href: "/manual", tint: "bg-amber-600" },
  ].filter((link) => link.value && link.href);

  const services = [
    { icon: ReceiptText, title: "အရောင်း POS", text: "Barcode သို့မဟုတ် ရှာဖွေပြီး မြန်မြန်ရောင်း၊ ငွေလက်ခံ၊ ဘောက်ချာ ထုတ်ပေးနိုင်သည်။" },
    { icon: Boxes, title: "ပစ္စည်းနှင့် လက်ကျန်", text: "စျေးနှုန်း၊ အရင်း၊ အမျိုးအစားနှင့် လက်ကျန်နည်းလာသည်များကို တစ်နေရာတည်း ကြည့်နိုင်သည်။" },
    { icon: Wrench, title: "ဖုန်းပြင်ဆင်ခြင်း", text: "ပြင်ရန် လက်ခံသည်မှ ပြင်ပြီး ပြန်ပေးသည်အထိ အခြေအနေအလိုက် စနစ်တကျ မှတ်ထားနိုင်သည်။" },
    { icon: Wallet, title: "ငွေစာရင်းများနှင့် ရရန်ပေးရန် အကြွေး", text: "ငွေသား၊ KBZPay၊ ဘဏ်နှင့် ရရန်ပေးရန် အကြွေးစာရင်းများကို တစ်ခုချင်းစီ ခွဲပြီး ကြည့်နိုင်သည်။" },
    { icon: BarChart3, title: "အစီရင်ခံစာ", text: "နေ့စဉ် ပိတ်စာရင်း၊ အမြတ်အရှုံးနှင့် spreadsheet export ဖြင့် ဆိုင်အခြေအနေကို ရှင်းရှင်းလင်းလင်း သိနိုင်သည်။" },
    { icon: Languages, title: "မြန်မာ · English · ไทย", text: "ဆိုင်အလုပ်သမားတိုင်း နားလည်လွယ်အောင် ဘာသာစကား ပြောင်းသုံးနိုင်သည်။" },
  ];
  const values = [
    { title: "ဆိုင်အစစ်က စခဲ့သည်", text: "ဆီဆိုင်မြို့က Mahar Shwe Mobile ဆိုင်အလုပ်ထဲက လိုအပ်ချက်တွေကို အခြေခံပြီး တည်ဆောက်ထားသည်။" },
    { title: "ရိုးရှင်းပြီး မြန်သည်", text: "နေ့တိုင်းသုံးရတဲ့ အလုပ်တွေကို ခလုတ်နည်းနည်းနဲ့ ပြီးအောင်၊ ဖုန်းပေါ်မှာလည်း အဆင်ပြေအောင် လုပ်ထားသည်။" },
    { title: "ကိုယ့်စာရင်း ကိုယ့်ဟာ", text: "ဆိုင်တိုင်းရဲ့ အရောင်း၊ လက်ကျန်နဲ့ အစီရင်ခံစာတွေက သီးသန့် workspace ထဲမှာပဲ ရှိသည်။" },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 overflow-x-clip">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 via-brand-500 to-brand-400 px-4 py-6 text-white shadow-sm dark:from-night-800 dark:via-brand-900 dark:to-brand-800 dark:ring-1 dark:ring-night-750 sm:px-6 sm:py-8">
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-gold-400/25 blur-2xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 right-24 h-40 w-40 rounded-full bg-brand-300/25 blur-2xl" />
        <div className="relative grid items-center gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
          <MaharLogo size={96} className="rounded-2xl bg-white shadow-lg" />
          <div className="min-w-0">
            <span className="inline-flex rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold tracking-wide text-brand-50 ring-1 ring-white/25">ကျွန်ုပ်တို့အကြောင်း · ABOUT US</span>
            <h1 className="mt-2.5 break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{about.appName}</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-brand-50 dark:text-zinc-300">
              မြန်မာဆိုင်ငယ်တွေအတွက် စာရင်းကိုင် app — အရောင်း၊ လက်ကျန်၊ ဖုန်းပြင်ဆင်ခြင်းနဲ့ အစီရင်ခံစာတွေကို တစ်နေရာတည်းမှာ ရှင်းရှင်းလင်းလင်း စီမံနိုင်သည်။
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full bg-white px-2.5 py-1 text-brand-800">Version {about.version}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-brand-50 ring-1 ring-white/25"><ShieldCheck size={13} /> သီးသန့် workspace</span>
              <span className="rounded-full bg-gold-400 px-2.5 py-1 text-brand-950">Mahar Shwe Mobile · ဆီဆိုင်မြို့</span>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <article className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-night-750 dark:bg-night-850 sm:p-5">
          <span className="text-[11px] font-bold tracking-wide text-brand-700 dark:text-brand-300">ကျွန်ုပ်တို့၏ ဇာတ်လမ်း</span>
          <h2 className="mt-1 text-lg font-extrabold leading-snug">ဆိုင်ကောင်တာကနေ စခဲ့တဲ့ software</h2>
          <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-zinc-300">
            Mahar POS ကို ဆီဆိုင်မြို့၊ တောင်ကြီး–လွိုင်ကော် လမ်းမကြီးပေါ်က Mahar Shwe Mobile ရဲ့ နေ့စဉ်အလုပ်တွေထဲကနေ တည်ဆောက်ထားတာပါ။
            အရောင်းစာရင်း၊ ပစ္စည်းလက်ကျန်၊ ဖုန်းပြင်ဆင်မှုနဲ့ အကြွေးစာရင်းတွေကို စာအုပ်ထဲမှာ ရှာနေရတဲ့ အချိန်တွေ လျော့သွားပြီး
            ဆိုင်ရှင်က ဆိုင်အခြေအနေကို ဖုန်းတစ်လုံးတည်းနဲ့ အချိန်မရွေး ကြည့်နိုင်ဖို့ ရည်ရွယ်ထားသည်။
          </p>
          <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-zinc-300">
            ဖုန်းဆိုင်၊ ပြင်ဆင်ရေးဆိုင်နဲ့ ဆိုင်ငယ်တိုင်းအတွက် အခမဲ့ စတင်သုံးနိုင်တဲ့ cloud software ဖြစ်ပြီး
            ဆိုင်တိုင်းရဲ့ စာရင်းတွေက ကိုယ်ပိုင် workspace ထဲမှာပဲ သီးသန့် ရှိသည်။
          </p>
        </article>
        <div className="grid gap-3">
          {values.map((v) => (
            <article key={v.title} className="flex gap-3 rounded-2xl border border-gray-200 bg-white p-3.5 dark:border-night-750 dark:bg-night-850">
              <span aria-hidden className="mt-0.5 h-full min-h-10 w-1 shrink-0 rounded-full bg-gradient-to-b from-brand-500 to-gold-400" />
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold leading-snug">{v.title}</h3>
                <p className="mt-0.5 text-[13px] leading-relaxed text-gray-600 dark:text-zinc-300">{v.text}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-night-750 dark:bg-night-850 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <span className="text-[11px] font-bold tracking-wide text-brand-700 dark:text-brand-300">ဘာတွေ လုပ်ပေးနိုင်သလဲ</span>
            <h2 className="mt-1 text-lg font-extrabold leading-snug">ဆိုင်တစ်ဆိုင်လုံးစာ တစ်နေရာတည်း</h2>
          </div>
          <Link href="/manual" className="inline-flex min-h-9 items-center rounded-lg bg-brand-600 px-3.5 text-[13px] font-bold text-white hover:bg-brand-700">အသုံးပြုနည်း ကြည့်မည်</Link>
        </div>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((item) => (
            <article key={item.title} className="flex h-full flex-col rounded-xl border border-gray-200 bg-gray-50 p-3.5 transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-sm dark:border-night-750 dark:bg-night-900 dark:hover:border-brand-700">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-600 text-white"><item.icon size={20} /></span>
              <h3 className="mt-2.5 text-sm font-extrabold leading-snug">{item.title}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-gray-600 dark:text-zinc-300">{item.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        <article className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-night-750 dark:bg-night-850">
          <header className="flex items-center justify-between gap-3 border-b border-gray-200 p-3 dark:border-night-750">
            <div><span className="text-xs font-bold text-brand-700 dark:text-brand-300">အကူအညီအတွက်</span>
              <h2 className="mt-0.5 text-base font-bold leading-snug">ဆက်သွယ်ရန်နှင့် Community</h2></div>
            <MessageCircle className="text-brand-700 dark:text-brand-300" size={24} />
          </header>
          <div className="grid grid-cols-2 gap-2.5 p-3">
            {links.map((link, i) => (
              <a href={link.href} target={link.href.startsWith("/") ? undefined : "_blank"} rel="noreferrer" key={link.label}
                className={cn("flex h-full min-h-[5.5rem] flex-col rounded-xl border border-gray-200 bg-gray-50 p-3 transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-sm dark:border-night-750 dark:bg-night-900 dark:hover:border-brand-700",
                  i === links.length - 1 && links.length % 2 === 1 && "col-span-2")}>
                <span className="flex items-start justify-between gap-2">
                  <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white", link.tint)}><link.icon size={20} /></span>
                  <ExternalLink size={15} className="mt-0.5 shrink-0 text-gray-400 dark:text-zinc-500" />
                </span>
                <span className="mt-2.5 text-xs font-semibold text-gray-500 dark:text-zinc-400">{link.label}</span>
                <b className="mt-0.5 break-words text-sm leading-snug">{link.value}</b>
              </a>
            ))}
          </div>
        </article>

        <article className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-night-750 dark:bg-night-850">
          <header className="flex items-center justify-between gap-3 border-b border-gray-200 p-3 dark:border-night-750">
            <div><span className="text-xs font-bold text-brand-700 dark:text-brand-300">သုံးနေသော ဆိုင်များ</span>
              <h2 className="mt-0.5 text-base font-bold leading-snug">အခုသုံးနေတဲ့ ဆိုင်များ</h2></div>
            <Smartphone className="text-brand-700 dark:text-brand-300" size={24} />
          </header>
          <p className="p-3 pb-2 text-sm leading-relaxed text-gray-600 dark:text-zinc-300">
            အခု Mahar POS သုံးနေတဲ့ ဆိုင်တွေပါ။ နောက်ဆုံးသတင်းနဲ့ အကူအညီတွေကို website မှာ ကြည့်နိုင်သည်။
          </p>
          <CustomerLive />
          {about.customerLiveUrl && (
            <a href={externalUrl(about.customerLiveUrl)} target="_blank" rel="noreferrer"
              className="mx-3 mb-3 mt-auto inline-flex min-h-10 w-fit items-center gap-2 whitespace-nowrap rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
              <Globe2 size={18} /> Website ဖွင့်မည်
            </a>
          )}
        </article>
      </section>

      {donations.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-night-750 dark:bg-night-850">
          <header className="flex items-start justify-between gap-3 border-b border-gray-200 p-3 dark:border-night-750">
            <div><span className="text-xs font-bold text-brand-700 dark:text-brand-300">ပံ့ပိုးပေးပါ</span>
              <h2 className="mt-0.5 text-base font-bold leading-snug">{about.appName} ကို ပံ့ပိုးမည်</h2>
              <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">မြန်မာ သို့မဟုတ် ထိုင်း နည်းလမ်းတစ်ခုခုနဲ့ ပံ့ပိုးနိုင်သည်။</p></div>
            <HeartHandshake className="shrink-0 text-brand-700 dark:text-brand-300" size={24} />
          </header>
          <div className="grid gap-3 p-3 sm:grid-cols-2 md:grid-cols-3">
            {donations.map((item) => <DonationCard item={item} key={item.title} />)}
          </div>
          <TopDonations list={community.donations} />
        </section>
      )}

      <UserFeedback list={community.feedback} />

      <section className="rounded-2xl bg-gradient-to-r from-brand-500 to-brand-400 px-4 py-5 text-center text-white dark:from-brand-800 dark:to-brand-700 sm:px-6">
        <h2 className="text-lg font-extrabold leading-snug">ဆိုင်စာရင်းကို ဒီနေ့ကစ ရှင်းရှင်းလင်းလင်း ထားလိုက်ပါ</h2>
        <p className="mx-auto mt-1 max-w-xl text-sm leading-relaxed text-brand-50">အသုံးပြုနည်းကို ကြည့်ပြီး စတင်နိုင်သလို၊ မေးစရာရှိရင် အပေါ်က ဆက်သွယ်ရန်တွေကနေ မေးနိုင်သည်။</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <Link href="/manual" className="inline-flex min-h-10 items-center rounded-lg bg-white px-4 text-sm font-bold text-brand-800 hover:bg-brand-50">အသုံးပြုနည်း ကြည့်မည်</Link>
          <a href={externalUrl(about.website)} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white/20 px-4 text-sm font-bold text-white ring-1 ring-white/40 hover:bg-white/30"><Globe2 size={16} /> maharpos.shop</a>
        </div>
      </section>

      <p className="pb-2 text-center text-xs text-gray-400 dark:text-zinc-500">
        {about.copyright || `© ${new Date().getFullYear()} ${about.appName}`}
      </p>
    </div>
  );
}
