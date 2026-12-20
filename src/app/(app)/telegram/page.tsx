"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw, Send } from "lucide-react";
import { api } from "@/lib/client";
import { Button, Card, ConfirmDialog, Input, Spinner, cn, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import { useLanguage } from "@/components/LanguageProvider";
import { TelegramReportsCard } from "@/components/TelegramReportsCard";
import { TelegramCustomersCard } from "@/components/TelegramCustomersCard";
import { PageHeader } from "@/components/PageHeader";

interface TelegramStatus {
  configured: boolean;
  linked: boolean;
  botUsername: string | null;
}
interface SaveResult {
  botUsername: string;
  deepLink: string;
}

/** Labels for this page only, Burmese first. Kept here (instead of the shared
 *  dictionaries) so the whole setup flow reads in one place; `useLanguage`
 *  picks the column, and the page-wide label pass leaves these as written. */
const L = {
  oneBot: {
    mm: "ဆိုင်အများစုအတွက် Bot တစ်ခုပဲ လိုပါတယ် — ကိုယ်ပိုင် Bot ပါ။ ဝယ်သူတွေလည်း အဲဒီ Bot ကိုပဲ သုံးလို့ Token အသစ် ထပ်မလိုပါ။",
    en: "Most shops need one bot only: My bot. Customers can use the same bot, so no other token is needed for them.",
    th: "ร้านส่วนใหญ่ใช้บอทเดียว: บอทของฉัน ลูกค้าใช้บอทเดียวกันได้ จึงไม่ต้องสร้างโทเค็นใหม่",
  },
  reportsOptional: {
    mm: "အောက်က အစီရင်ခံစာ Bot က ရွေးချယ်စရာပါ — Group သို့မဟုတ် Channel ကို အစီရင်ခံစာ ပို့ဖို့ပဲ ဖြစ်ပါတယ်။",
    en: "The Reports bot further down is optional. It only sends reports to a group or channel.",
    th: "บอทรายงานด้านล่างเป็นตัวเลือก ใช้ส่งรายงานไปกลุ่มหรือช่องเท่านั้น",
  },
  myBot: {
    mm: "ကိုယ်ပိုင် Bot (Chat မှ စာရင်းသွင်းရန်)",
    en: "My bot (records from chat)",
    th: "บอทของฉัน (บันทึกจากแชท)",
  },
  customers: { mm: "ဝယ်သူများ", en: "Customers", th: "ลูกค้า" },
  reports: { mm: "အစီရင်ခံစာ Bot", en: "Reports bot", th: "บอทรายงาน" },
  statusReady: { mm: "ချိတ်ဆက်ပြီး — အသုံးပြုရန် အသင့်", en: "Connected — ready to use", th: "เชื่อมต่อแล้ว — พร้อมใช้งาน" },
  statusHalf: { mm: "Bot ချိတ်ပြီး — Chat ချိတ်ရန် ကျန်သေးသည်", en: "Bot connected — chat still to link", th: "เชื่อมต่อบอทแล้ว — ยังต้องเชื่อมแชท" },
  statusNone: { mm: "Bot မချိတ်ရသေးပါ", en: "No bot connected yet", th: "ยังไม่ได้เชื่อมต่อบอท" },
  stepToken: { mm: "Bot Token ထည့်ပြီး", en: "Bot token saved", th: "บันทึกโทเค็นบอทแล้ว" },
  stepChat: { mm: "ကိုယ့် Chat ချိတ်ပြီး", en: "Your chat linked", th: "เชื่อมแชทของคุณแล้ว" },
  stepReady: { mm: "/menu ဖြင့် စာရင်းသွင်းနိုင်ပြီ", en: "Ready to record with /menu", th: "บันทึกด้วย /menu ได้แล้ว" },
  nextNone: {
    mm: "အောက်က အဆင့် ၁–၄ အတိုင်း လုပ်ပါ။ ၂ မိနစ်ခန့်ပဲ ကြာပါတယ်။",
    en: "Follow steps 1–4 below. It takes about two minutes.",
    th: "ทำตามขั้นตอน 1–4 ด้านล่าง ใช้เวลาประมาณสองนาที",
  },
  nextHalf: {
    mm: "Bot ကိုဖွင့်ပြီး စာတစ်ကြောင်း ပို့လိုက်ပါ။ ပြီးရင် ဒီစာမျက်နှာမှာ «ချိတ်ဆက်မှု ပြန်စစ်မည်» ကို နှိပ်ပါ။",
    en: "Open the bot and send it any message, then tap “Check connection” on this page.",
    th: "เปิดบอทแล้วส่งข้อความใดก็ได้ จากนั้นกด “ตรวจสอบการเชื่อมต่อ” ในหน้านี้",
  },
  nextReady: {
    mm: "Telegram မှာ Bot ကိုဖွင့်ပြီး /menu ပို့ရင် စာရင်းသွင်း ခလုတ်တွေ ပေါ်လာပါမယ်။",
    en: "Open your bot in Telegram and send /menu for the quick-start keyboard.",
    th: "เปิดบอทใน Telegram แล้วส่ง /menu เพื่อแสดงปุ่มบันทึกด่วน",
  },
  recordWhat: {
    mm: "လူတိုင်း ကိုယ်ပိုင် Bot ဖြင့် App မဖွင့်ဘဲ Chat ကနေ ဒီစာရင်းတွေ သွင်းနိုင်ပါတယ် —",
    en: "Each person uses their own Telegram bot to record these entries from a chat quick-start menu, without opening the app —",
    th: "แต่ละคนใช้บอท Telegram ของตัวเองบันทึกจากแชทได้โดยไม่ต้องเปิดแอป —",
  },
  income: { mm: "ဝင်ငွေ", en: "Income", th: "รายรับ" },
  expense: { mm: "ထွက်ငွေ", en: "Expense", th: "รายจ่าย" },
  transfer: { mm: "ငွေလွှဲ", en: "Transfer", th: "โอนเงิน" },
  withdraw: { mm: "ငွေထုတ်", en: "Withdraw", th: "ถอนเงิน" },
  topup: { mm: "ဖုန်းဖြည့်", en: "Top-up", th: "เติมเงิน" },
  credit: { mm: "အကြွေး", en: "Credit", th: "เครดิต" },
  setupTitle: { mm: "Bot ချိတ်နည်း အဆင့်ဆင့်", en: "How to connect, step by step", th: "วิธีเชื่อมต่อทีละขั้นตอน" },
  setupAgain: { mm: "Bot အသစ် ပြန်လုပ်နည်း ကြည့်ရန်", en: "Show how to make a new bot again", th: "ดูวิธีสร้างบอทใหม่" },
  s1: {
    mm: "Telegram ဖွင့်ပြီး @BotFather ကို စာပို့ပါ",
    en: "Open Telegram and message @BotFather",
    th: "เปิด Telegram แล้วส่งข้อความถึง @BotFather",
  },
  s2: {
    mm: "/newbot ပို့ပြီး မေးတာတွေ ဖြေပါ (Bot နာမည် ရွေးရပါမယ်)",
    en: "Send /newbot and follow the prompts (you choose the bot's name)",
    th: "ส่ง /newbot แล้วทำตามขั้นตอน (เลือกชื่อบอท)",
  },
  s3: {
    mm: "BotFather ပေးတဲ့ Token ကို ကူးပြီး အောက်က အကွက်မှာ ကပ်ပါ",
    en: "Copy the token BotFather gives you and paste it in the box below",
    th: "คัดลอกโทเค็นที่ BotFather ให้ แล้ววางในช่องด้านล่าง",
  },
  s4: {
    mm: "«Bot ချိတ်မည်» နှိပ်ပြီးရင် ကိုယ့် Bot ကိုဖွင့်ပြီး စာတစ်ကြောင်း ပို့ပါ — Chat ချိတ်ပြီးသား ဖြစ်ပါမယ်",
    en: "After tapping “Connect bot”, open your bot and send it any message — that links your chat",
    th: "หลังกด “เชื่อมต่อบอท” ให้เปิดบอทของคุณแล้วส่งข้อความใดก็ได้ เพื่อเชื่อมแชท",
  },
  openBotFather: { mm: "@BotFather ဖွင့်မည်", en: "Open @BotFather", th: "เปิด @BotFather" },
  tokenLabel: { mm: "Bot Token (BotFather မှ ရသောကုဒ်)", en: "Bot token (the code from @BotFather)", th: "โทเค็นบอท (รหัสจาก @BotFather)" },
  tokenHelp: {
    mm: "Token ကို ဘယ်သူ့ကိုမှ မပြပါနဲ့။ ဒီ Token ရှိသူက Bot ကို ထိန်းချုပ်နိုင်ပါတယ်။",
    en: "Never show the token to anyone — whoever has it controls the bot.",
    th: "อย่าแสดงโทเค็นให้ใครเห็น ผู้ที่มีโทเค็นควบคุมบอทได้",
  },
  tokenShort: {
    mm: "Token တိုနေပါတယ် — BotFather ပေးတဲ့ ကုဒ်အပြည့်အစုံကို ကူးကပ်ပါ။",
    en: "That token looks too short — paste the whole code BotFather gave you.",
    th: "โทเค็นสั้นเกินไป — วางรหัสทั้งหมดที่ BotFather ให้",
  },
  connect: { mm: "Bot ချိတ်မည်", en: "Connect bot", th: "เชื่อมต่อบอท" },
  connecting: { mm: "ချိတ်နေသည်…", en: "Connecting…", th: "กำลังเชื่อมต่อ…" },
  connectedToast: { mm: "Bot ချိတ်ပြီးပါပြီ — Bot ကိုဖွင့်ပြီး စာပို့ပါ", en: "Bot connected — open it and send a message", th: "เชื่อมต่อบอทแล้ว — เปิดบอทแล้วส่งข้อความ" },
  openBot: { mm: "Bot ဖွင့်မည်", en: "Open bot", th: "เปิดบอท" },
  check: { mm: "ချိတ်ဆက်မှု ပြန်စစ်မည်", en: "Check connection", th: "ตรวจสอบการเชื่อมต่อ" },
  checking: { mm: "စစ်နေသည်…", en: "Checking…", th: "กำลังตรวจสอบ…" },
  nowLinked: { mm: "Chat ချိတ်ပြီးပါပြီ — /menu ပို့ပြီး သုံးနိုင်ပါပြီ", en: "Chat linked — send /menu to start", th: "เชื่อมแชทแล้ว — ส่ง /menu เพื่อเริ่ม" },
  notYet: {
    mm: "Chat မချိတ်သေးပါ — Bot ကိုဖွင့်ပြီး စာတစ်ကြောင်း ပို့ပြီးမှ ပြန်စစ်ပါ",
    en: "Chat not linked yet — open the bot, send it a message, then check again",
    th: "ยังไม่เชื่อมแชท — เปิดบอท ส่งข้อความ แล้วตรวจสอบอีกครั้ง",
  },
  disconnect: { mm: "Bot ဖြုတ်မည်", en: "Disconnect bot", th: "ยกเลิกการเชื่อมต่อบอท" },
  disconnectTitle: { mm: "Bot ဖြုတ်မလား?", en: "Disconnect this bot?", th: "ยกเลิกการเชื่อมต่อบอทนี้?" },
  disconnectBody: {
    mm: "Chat ကနေ စာရင်းသွင်းလို့ မရတော့ပါ။ နောက်မှ Token ပြန်ထည့်ပြီး ပြန်ချိတ်နိုင်ပါတယ်။",
    en: "Recording from chat will stop. You can reconnect later by pasting the token again.",
    th: "การบันทึกจากแชทจะหยุด สามารถเชื่อมต่อใหม่ภายหลังโดยวางโทเค็นอีกครั้ง",
  },
  disconnectedToast: { mm: "Bot ဖြုတ်ပြီးပါပြီ", en: "Telegram bot disconnected", th: "ยกเลิกการเชื่อมต่อบอทแล้ว" },
  copy: { mm: "ကူးမည်", en: "Copy", th: "คัดลอก" },
  copied: { mm: "ကူးပြီး", en: "Copied", th: "คัดลอกแล้ว" },
  copyFailed: { mm: "ကူးလို့ မရပါ — စာကို ဖိပြီး ကိုယ်တိုင် ကူးပါ", en: "Could not copy — press and hold the text to copy it", th: "คัดลอกไม่ได้ — กดค้างที่ข้อความเพื่อคัดลอก" },
  failed: { mm: "မအောင်မြင်ပါ — ထပ်ကြိုးစားပါ", en: "Failed — please try again", th: "ไม่สำเร็จ — ลองอีกครั้ง" },
} as const;
type LabelKey = keyof typeof L;

/** A command / username with a copy button beside it, so it never has to be typed. */
function CopyChip({ text, copyLabel, copiedLabel, onError }: { text: string; copyLabel: string; copiedLabel: string; onError: () => void }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 1800);
    } catch {
      onError();
    }
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1 align-middle">
      <code className="min-w-0 truncate rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-800 dark:bg-night-800 dark:text-zinc-100">{text}</code>
      <button
        type="button"
        onClick={copy}
        aria-label={`${copyLabel} ${text}`}
        className={cn(
          "inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium transition",
          done
            ? "border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300"
            : "border-gray-300 bg-white text-gray-600 hover:bg-gray-50 dark:border-night-750 dark:bg-night-800 dark:text-zinc-300 dark:hover:bg-night-750",
        )}
      >
        {done ? <Check size={14} /> : <Copy size={14} />}
        {done ? copiedLabel : copyLabel}
      </button>
    </span>
  );
}

export default function TelegramPage() {
  const [tg, setTg] = useState<TelegramStatus | null>(null);
  const [token, setToken] = useState("");
  const [saved, setSaved] = useState<SaveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const { push } = useToast();
  const { hasPerm, featureEnabled } = useAuth();
  const lang = useLanguage();
  const t = (k: LabelKey) => L[k][lang] ?? L[k].mm;

  const load = useCallback((): Promise<TelegramStatus | null> => {
    return api<TelegramStatus>("/api/v1/telegram/link")
      .then((next) => { setTg(next); return next; })
      .catch((e) => {
        push(e instanceof Error ? e.message : L.failed[lang], "error");
        return null;
      });
  }, [push, lang]);
  useEffect(() => { void load(); }, [load]);

  async function saveToken() {
    setBusy(true);
    try {
      const result = await api<SaveResult>("/api/v1/telegram/link", { method: "POST", body: { botToken: token.trim() } });
      setSaved(result);
      setToken("");
      push(t("connectedToast"));
      void load();
    } catch (e) {
      push(e instanceof Error ? e.message : t("failed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    setBusy(true);
    try {
      await api("/api/v1/telegram/link", { method: "DELETE" });
      push(t("disconnectedToast"));
      setSaved(null);
      void load();
    } catch (e) {
      push(e instanceof Error ? e.message : t("failed"), "error");
    } finally {
      setBusy(false);
    }
  }

  /** After messaging the bot in Telegram, this is how the user sees the link land
   *  without reloading the whole page. */
  async function checkLink() {
    setChecking(true);
    try {
      const next = await load();
      if (next) push(next.linked ? t("nowLinked") : t("notYet"), next.linked ? "success" : "error");
    } finally {
      setChecking(false);
    }
  }

  if (!tg) return <Spinner />;

  const configured = tg.configured || !!saved;
  const linked = tg.linked;
  const username = tg.botUsername ?? saved?.botUsername ?? null;
  const botUrl = saved?.deepLink ?? (username ? `https://t.me/${username}` : null);
  const entryTypes = [
    t("income"), t("expense"), t("transfer"), t("withdraw"),
    featureEnabled("biller") ? t("topup") : "",
    featureEnabled("credit") ? t("credit") : "",
  ].filter(Boolean).join(lang === "mm" ? "၊ " : ", ");
  const copyError = () => push(t("copyFailed"), "error");
  const chip = (text: string) => (
    <CopyChip text={text} copyLabel={t("copy")} copiedLabel={t("copied")} onError={copyError} />
  );

  const steps: { text: string; chip?: string }[] = [
    { text: t("s1"), chip: "@BotFather" },
    { text: t("s2"), chip: "/newbot" },
    { text: t("s3") },
    { text: t("s4") },
  ];
  const setupSteps = (
    <div className="space-y-2">
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="flex items-start gap-2.5">
            <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{i + 1}</span>
            <span className="min-w-0 flex-1 text-sm leading-relaxed text-gray-700 dark:text-zinc-200">
              {s.text}
              {s.chip && <span className="mt-1 flex">{chip(s.chip)}</span>}
            </span>
          </li>
        ))}
      </ol>
      <a
        href="https://t.me/BotFather"
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50 dark:border-night-700 dark:bg-night-800 dark:text-zinc-200 dark:hover:bg-night-750"
      >
        <ExternalLink size={15} />
        {t("openBotFather")}
      </a>
    </div>
  );

  const checklist = [
    { done: configured, label: t("stepToken") },
    { done: linked, label: t("stepChat") },
    { done: linked, label: t("stepReady") },
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-3 pb-2">
      <PageHeader title={<>Telegram</>} />

      {/* Status first: is it connected, which bot, and what is the next step. */}
      <Card
        className={cn(
          "space-y-2.5",
          linked
            ? "border-brand-200 bg-brand-50/70 dark:border-brand-500/30 dark:bg-brand-500/10"
            : configured
              ? "border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10"
              : "",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", linked ? "bg-brand-600" : configured ? "bg-amber-500" : "bg-gray-400")} />
          <span className={cn("min-w-0 text-sm font-semibold leading-snug", linked ? "text-brand-800 dark:text-brand-300" : configured ? "text-amber-800 dark:text-amber-300" : "text-gray-800 dark:text-zinc-100")}>
            {linked ? t("statusReady") : configured ? t("statusHalf") : t("statusNone")}
          </span>
          {username && chip(`@${username}`)}
        </div>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] leading-snug">
          {checklist.map((c) => (
            <li key={c.label} className={cn("flex items-center gap-1.5", c.done ? "font-medium text-brand-700 dark:text-brand-300" : "text-gray-500 dark:text-zinc-400")}>
              <span aria-hidden className={cn("grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border", c.done ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 dark:border-night-750")}>
                {c.done && <Check size={11} strokeWidth={3} />}
              </span>
              {c.label}
            </li>
          ))}
        </ul>
        <p className="text-sm leading-relaxed text-gray-600 dark:text-zinc-300">
          {linked ? t("nextReady") : configured ? t("nextHalf") : t("nextNone")}
        </p>
        <p className="border-t border-gray-200/70 pt-2 text-[13px] leading-relaxed text-gray-500 dark:border-night-750 dark:text-zinc-400">
          {t("oneBot")}
          {hasPerm("settings.manage") && <> {t("reportsOptional")}</>}
        </p>
      </Card>

      {/* Jump links: the page is long on a phone once the owner cards are shown. */}
      {hasPerm("settings.manage") && (
        <nav className="flex flex-wrap gap-1.5" aria-label="Telegram">
          {[
            ["#tg-my-bot", t("myBot")],
            ["#tg-customers", t("customers")],
            ["#tg-reports", t("reports")],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="inline-flex min-h-9 items-center whitespace-nowrap rounded-full border border-gray-300 bg-white px-3 text-[13px] font-medium text-gray-700 hover:bg-gray-50 dark:border-night-700 dark:bg-night-800 dark:text-zinc-200 dark:hover:bg-night-750"
            >
              {label}
            </a>
          ))}
        </nav>
      )}

      <section id="tg-my-bot" className="scroll-mt-20 space-y-3">
        <h2 className="pt-1 font-semibold">{t("myBot")}</h2>
        <Card className="space-y-3">
          <p className="text-sm leading-relaxed text-gray-600 dark:text-zinc-300">
            {t("recordWhat")} <b className="text-gray-800 dark:text-zinc-100">{entryTypes}</b>
          </p>

          {!configured ? (
            <>
              <h3 className="text-sm font-semibold">{t("setupTitle")}</h3>
              {setupSteps}
              <div className="space-y-2 border-t border-gray-100 pt-3 dark:border-night-750">
                <Input
                  label={t("tokenLabel")}
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="123456789:AA…"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <p className={cn("text-xs leading-relaxed", token.trim().length > 0 && token.trim().length < 20 ? "text-amber-700 dark:text-amber-300" : "text-gray-500 dark:text-zinc-400")}>
                  {token.trim().length > 0 && token.trim().length < 20 ? t("tokenShort") : t("tokenHelp")}
                </p>
                <Button className="w-full sm:w-auto" disabled={busy || token.trim().length < 20} onClick={saveToken}>
                  {busy ? t("connecting") : t("connect")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="flex flex-wrap items-center gap-2 text-sm leading-relaxed text-gray-600 dark:text-zinc-300">
                {linked ? t("nextReady") : t("nextHalf")}
                {chip(linked ? "/menu" : "/start")}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {botUrl && username && (
                  <a
                    href={botUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700"
                  >
                    <Send size={16} className="shrink-0" />
                    <span className="min-w-0 truncate">{t("openBot")} @{username}</span>
                  </a>
                )}
                <Button variant="secondary" disabled={checking || busy} onClick={checkLink}>
                  <RefreshCw size={15} className={cn("mr-1.5 inline", checking && "animate-spin")} />
                  {checking ? t("checking") : t("check")}
                </Button>
                <Button variant="ghost" className="text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10" disabled={busy} onClick={() => setConfirmOff(true)}>
                  {t("disconnect")}
                </Button>
              </div>
              {/* Already set up, so the guide folds away but stays reachable. */}
              <details className="border-t border-gray-100 pt-2 dark:border-night-750">
                <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium text-brand-700 dark:text-brand-300">
                  {t("setupAgain")}
                </summary>
                <div className="pt-2">{setupSteps}</div>
              </details>
            </>
          )}
        </Card>
      </section>

      {/* Customers write to this same bot, so their settings sit right under it. */}
      {hasPerm("settings.manage") && (
        <div id="tg-customers" className="scroll-mt-20">
          <TelegramCustomersCard />
        </div>
      )}

      {hasPerm("settings.manage") && (
        <div id="tg-reports" className="scroll-mt-20 pt-1">
          <TelegramReportsCard />
        </div>
      )}

      <ConfirmDialog
        open={confirmOff}
        onClose={() => setConfirmOff(false)}
        onConfirm={unlink}
        title={t("disconnectTitle")}
        message={t("disconnectBody")}
        confirmLabel={t("disconnect")}
        danger
      />
    </div>
  );
}
