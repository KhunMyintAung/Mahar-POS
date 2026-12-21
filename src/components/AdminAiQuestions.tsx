"use client";

import { useEffect, useState } from "react";
import { Bot, MessageCircleQuestion } from "lucide-react";
import { fmtDateTime } from "@/lib/format";
import { AdminEmpty, AdminPager, AdminPill, AdminSearch, AdminSection, pageSlice } from "@/components/AdminUi";
import type { AiProvider } from "@/lib/aiKey";

// Not imported from aiKey: that module pulls in Prisma and node crypto, which a client component can't.
const PROVIDER_NAME: Record<AiProvider, string> = { OPENAI: "OpenAI", GEMINI: "Gemini", DEEPSEEK: "DeepSeek" };

interface Profile {
  userId: string; name: string; username: string; shop: string; provider: string;
  count: number; unanswered: number; persona: string; firstAt: string; lastAt: string;
  topics: { topic: string; label: string; count: number; percent: number }[];
  latest: string[];
}

interface Recent {
  id: string; question: string; topic: string; answered: boolean; createdAt: string; name: string; username: string; shop: string;
}

/** What users ask the Telegram AI helper: one card per user saying what they care about,
 *  then the latest questions from everyone. */
export function AdminAiQuestions() {
  const [data, setData] = useState<{ total: number; profiles: Profile[]; recent: Recent[] } | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    fetch("/api/admin/ai-questions", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => (b.ok ? setData(b.data) : setError(b.error || "Failed")))
      .catch(() => setError("Failed"));
  }, []);

  if (error) return <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</div>;
  if (!data) return <p className="p-4 text-sm text-gray-500 dark:text-zinc-400">တင်နေသည်…</p>;

  const needle = q.trim().toLowerCase();
  const profiles = data.profiles.filter((p) => !needle || [p.name, p.username, p.shop, p.persona].some((v) => v.toLowerCase().includes(needle)));
  const recent = data.recent.filter((r) => !needle || [r.question, r.name, r.username, r.shop, r.topic].some((v) => v.toLowerCase().includes(needle)));
  const paging = pageSlice(recent, page, 20);

  return (
    <div className="space-y-2">
      <AdminSection icon={Bot} title="AI ကို မေးသော အသုံးပြုသူများ"
        hint={`မေးခွန်း ${data.total} ခု · အသုံးပြုသူ ${data.profiles.length} ဦး။ မေးခွန်းများသာ သိမ်းပြီး အဖြေများ မသိမ်းပါ။`}
        actions={<AdminSearch value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="အမည်, ဆိုင်, မေးခွန်း ရှာမည်" className="sm:w-64" />}>
        {profiles.length === 0 ? (
          <AdminEmpty title={needle ? "မတွေ့ပါ" : "မေးခွန်း မရှိသေးပါ"} hint={needle ? "ရှာထားသော စာလုံးကို ပြောင်းကြည့်ပါ။" : undefined} />
        ) : (
          <div className="grid gap-2 md:grid-cols-2">
            {profiles.map((p) => (
              <article key={p.userId} className="rounded-lg border border-gray-200 p-2.5 dark:border-night-750">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{p.name} <span className="text-xs font-normal text-gray-500 dark:text-zinc-400">@{p.username}</span></p>
                    <p className="truncate text-xs text-gray-500 dark:text-zinc-400">{p.shop} · {PROVIDER_NAME[p.provider as AiProvider] ?? p.provider}</p>
                  </div>
                  <AdminPill tone="brand">{p.count} မေးခွန်း</AdminPill>
                </div>
                <p className="mt-1 text-[13px] font-medium text-brand-700 dark:text-brand-300">{p.persona}</p>
                <div className="mt-1 space-y-0.5">
                  {p.topics.map((t) => (
                    <div key={t.topic} className="flex items-center gap-2 text-xs">
                      <span className="w-24 shrink-0 truncate">{t.label}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100 dark:bg-night-800">
                        <span className="block h-full rounded-full bg-brand-500" style={{ width: `${t.percent}%` }} />
                      </span>
                      <span className="w-14 shrink-0 text-right tabular-nums text-gray-500 dark:text-zinc-400">{t.count} · {t.percent}%</span>
                    </div>
                  ))}
                </div>
                <ul className="mt-1 space-y-0.5 text-xs text-gray-600 dark:text-zinc-300">
                  {p.latest.map((question, i) => <li key={i} className="truncate">• {question}</li>)}
                </ul>
                <p className="mt-1 text-[11px] tabular-nums text-gray-400 dark:text-zinc-500">
                  ပထမ {fmtDateTime(p.firstAt)} · နောက်ဆုံး {fmtDateTime(p.lastAt)}{p.unanswered ? ` · မဖြေရသေး ${p.unanswered}` : ""}
                </p>
              </article>
            ))}
          </div>
        )}
      </AdminSection>

      <AdminSection icon={MessageCircleQuestion} pad={false} title="နောက်ဆုံး မေးခွန်းများ">
        {recent.length === 0 ? <AdminEmpty title="မေးခွန်း မတွေ့ပါ" /> : (<>
          <div className="divide-y divide-gray-100 dark:divide-night-800">
            {paging.rows.map((r) => (
              <article key={r.id} className="space-y-0.5 px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <AdminPill tone="gray">{r.topic}</AdminPill>
                  {!r.answered && <AdminPill tone="red">မဖြေရသေး</AdminPill>}
                  <span className="ml-auto text-[11px] tabular-nums text-gray-400 dark:text-zinc-500">{fmtDateTime(r.createdAt)}</span>
                </div>
                <p className="break-words text-[13px] leading-snug">{r.question}</p>
                <p className="truncate text-xs text-gray-500 dark:text-zinc-400">{r.name} · {r.shop}</p>
              </article>
            ))}
          </div>
          <AdminPager page={paging.page} pages={paging.pages} total={recent.length} onPage={setPage} />
        </>)}
      </AdminSection>
    </div>
  );
}
