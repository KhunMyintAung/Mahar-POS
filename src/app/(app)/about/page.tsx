"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { MaharLogo } from "@/components/MaharLogo";
import {
  ExternalLink, Globe2, HeartHandshake, MessageCircle, MessageSquareHeart,
  QrCode, ShieldCheck, Smartphone, Star, Trophy,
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
    <article className="overflow-hidden rounded-lg border border-gray-200 bg-gray-50 dark:border-white/10 dark:bg-zinc-950">
      <div className="relative grid aspect-square place-items-center bg-white p-3 dark:bg-gray-100">
        {qr ? (
          <Image src={qr} alt={`${item.title} QR code`} fill unoptimized className="object-contain p-3" />
        ) : (
          <div className="flex flex-col items-center gap-2 text-gray-400">
            <QrCode size={38} />
            <span className="text-xs font-medium">Generating QR</span>
          </div>
        )}
      </div>
      <div className="border-t border-gray-200 bg-white p-4 dark:border-white/10 dark:bg-zinc-900">
        <span className="text-xs font-semibold text-teal-700 dark:text-brand-300">{item.subtitle}</span>
        <h3 className="mt-1 text-base font-bold">{item.title}</h3>
        <p className="mt-2 break-all text-xs leading-5 text-gray-600 dark:text-zinc-300">{item.name}</p>
      </div>
    </article>
  );
}

interface ShownFeedback { id: string; shopName: string; userName: string; rating: number | null; message: string; createdAt: string }


/** The biggest donations so far, kept in the admin portal. */
function TopDonations({ list }: { list: GivenDonation[] }) {
  if (list.length === 0) return null;
  return (
    <div className="border-t border-gray-200 p-4 dark:border-white/10">
      <h3 className="flex items-center gap-2 text-sm font-bold"><Trophy size={16} className="text-amber-500" />Top Donations</h3>
      <p className="mt-0.5 text-xs text-gray-500 dark:text-zinc-400">Thank you for supporting Mahar Mini POS.</p>
      <ol className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-white/10 dark:border-white/10">
        {list.map((d, i) => (
          <li key={d.id} className={cn("flex items-center gap-3 px-3 py-2 text-sm", i === 0 && "bg-amber-50/70 dark:bg-amber-500/10")}>
            <span className="w-6 text-center text-xs font-semibold text-gray-400">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="break-words font-semibold">{d.name}</div>
              <div className="text-xs text-gray-500 dark:text-zinc-400">{[d.method, d.date && d.date.split("-").reverse().join(".")].filter(Boolean).join(" · ")}</div>
            </div>
            <b className="whitespace-nowrap tabular-nums text-teal-700 dark:text-brand-300">{`${d.amount.toLocaleString("en-US")} Ks`}</b>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** What shops say about the app (the ones the admin picked), and a box to send your own. */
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
    <section className="border border-gray-200 bg-white dark:border-white/10 dark:bg-zinc-900">
      <header className="flex items-start justify-between gap-4 border-b border-gray-200 p-4 dark:border-white/10">
        <div><span className="text-xs font-bold text-brand-700 dark:text-brand-400">USER FEEDBACK</span>
          <h2 className="mt-1 text-lg font-bold">What shops say</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">Tell us what works, what is hard, or what you want next.</p></div>
        <MessageSquareHeart className="text-brand-700 dark:text-brand-400" size={28} />
      </header>
      <div className="grid gap-4 p-4 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-2">
          {list.length === 0 && <p className="text-sm text-gray-500 dark:text-zinc-400">No feedback shown yet. Be the first!</p>}
          {list.map((f) => (
            <article key={f.id} className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-zinc-950">
              <div className="flex flex-wrap items-center gap-x-2 text-sm">
                <b>{f.shopName}</b>
                <span className="text-xs text-gray-500 dark:text-zinc-400">{f.userName}</span>
                {f.rating && <span className="text-xs text-amber-500">{"★".repeat(f.rating)}<span className="text-gray-300 dark:text-zinc-600">{"★".repeat(5 - f.rating)}</span></span>}
                <span className="ml-auto text-[11px] text-gray-400">{fmtDateTime(f.createdAt)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-zinc-300">{f.message}</p>
            </article>
          ))}
        </div>
        <div className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-white/10">
          <h3 className="text-sm font-semibold">Send your feedback</h3>
          {sent ? (
            <div className="space-y-2">
              <p className="text-sm text-green-700 dark:text-green-400">Thank you! Your feedback reached us.</p>
              <Button size="sm" variant="secondary" onClick={() => setSent(false)}>Send another</Button>
            </div>
          ) : (
            <>
              <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" aria-label={`${n} stars`} onClick={() => setRating(rating === n ? null : n)}
                    className={cn("rounded p-0.5", rating && n <= rating ? "text-amber-500" : "text-gray-300 dark:text-zinc-600")}>
                    <Star size={22} fill="currentColor" />
                  </button>
                ))}
              </div>
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} maxLength={1000}
                placeholder="Write your feedback…"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base outline-none focus:border-brand-500 dark:border-white/15 dark:bg-zinc-800 sm:text-sm" />
              <Button size="sm" disabled={busy || message.trim().length < 3} onClick={send}>Send feedback</Button>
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
    { label: "Viber", value: about.viber, href: about.viberUrl },
    { label: "Community", value: "Mahar POS Community", href: externalUrl(about.community) },
    { label: "Telegram", value: about.telegram, href: telegramUrl(about.telegram) },
    { label: "Website", value: "maharpos.shop", href: externalUrl(about.website) },
    { label: "Manual", value: "User manual · အသုံးပြုနည်း", href: "/manual" },
  ].filter((link) => link.value && link.href);

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <section className="bg-teal-950 px-5 py-8 text-white dark:bg-zinc-900 dark:ring-1 dark:ring-white/10 sm:px-8">
        <span className="text-xs font-bold uppercase tracking-wide text-teal-200 dark:text-brand-300">About Us</span>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <MaharLogo size={148} className="rounded-xl bg-white" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{about.appName}</h1>
            <p className="mt-1 text-sm text-teal-100 dark:text-zinc-400">Version {about.version}</p>
          </div>
        </div>
        <p className="mt-5 max-w-2xl text-sm leading-6 text-teal-50 dark:text-zinc-300">{about.description}</p>
        <p className="mt-4 flex items-center gap-1.5 text-xs font-semibold text-teal-100 dark:text-zinc-300">
          <ShieldCheck size={15} /> Private business workspace
        </p>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <article className="border border-gray-200 bg-white dark:border-white/10 dark:bg-zinc-900">
          <header className="flex items-center justify-between border-b border-gray-200 p-4 dark:border-white/10">
            <div><span className="text-xs font-bold text-teal-700 dark:text-brand-300">FOR SUPPORT</span>
              <h2 className="mt-1 text-lg font-bold">Contact &amp; Community</h2></div>
            <MessageCircle className="text-teal-700 dark:text-brand-300" size={24} />
          </header>
          <div className="divide-y divide-gray-100 dark:divide-white/10">
            {links.map((link) => (
              <a href={link.href} target="_blank" rel="noreferrer" key={link.label}
                className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-sm hover:bg-gray-50 dark:hover:bg-zinc-800">
                <span className="whitespace-nowrap text-xs font-semibold text-gray-500 dark:text-zinc-400">{link.label}</span>
                <b className="min-w-0 truncate">{link.value}</b>
                <ExternalLink size={16} />
              </a>
            ))}
          </div>
        </article>

        <article className="flex flex-col border border-gray-200 bg-white dark:border-white/10 dark:bg-zinc-900">
          <header className="flex items-center justify-between border-b border-gray-200 p-4 dark:border-white/10">
            <div><span className="text-xs font-bold text-brand-700 dark:text-brand-400">CUSTOMER LIVE</span>
              <h2 className="mt-1 text-lg font-bold">Show our customer live</h2></div>
            <Smartphone className="text-brand-700 dark:text-brand-400" size={24} />
          </header>
          <p className="p-4 pb-3 text-sm leading-6 text-gray-600 dark:text-zinc-300">
            Shops using Mahar POS right now. Latest updates, customer service and support are on our website.
          </p>
          <CustomerLive />
          {about.customerLiveUrl && (
            <a href={externalUrl(about.customerLiveUrl)} target="_blank" rel="noreferrer"
              className="mx-4 mb-4 mt-auto inline-flex min-h-11 w-fit items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white">
              <Globe2 size={18} /> Open Website
            </a>
          )}
        </article>
      </section>

      {donations.length > 0 && (
        <section className="border border-gray-200 bg-white dark:border-white/10 dark:bg-zinc-900">
          <header className="flex items-start justify-between gap-4 border-b border-gray-200 p-4 dark:border-white/10">
            <div><span className="text-xs font-bold text-teal-700 dark:text-brand-300">PLEASE DONATE</span>
              <h2 className="mt-1 text-lg font-bold">Support {about.appName}</h2>
              <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">Choose a local, worldwide, or Thailand donation method.</p></div>
            <HeartHandshake className="text-teal-700 dark:text-brand-300" size={28} />
          </header>
          <div className="grid gap-4 p-4 md:grid-cols-3">
            {donations.map((item) => <DonationCard item={item} key={item.title} />)}
          </div>
          <TopDonations list={community.donations} />
        </section>
      )}

      <UserFeedback list={community.feedback} />

      <p className="pb-2 text-center text-xs text-gray-400">
        {about.copyright || `© ${new Date().getFullYear()} ${about.appName}`}
      </p>
    </div>
  );
}
