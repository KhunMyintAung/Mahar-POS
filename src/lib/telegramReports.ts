import { currencyLanguage, type AppLanguage } from "./currency";
import { prisma } from "./prisma";
import { sendMessageWith } from "./telegram";
import { addDays, dateRangeUtc, isValidBusinessDate, shopClock, todayBusinessDate } from "./dates";
import { inShopZone } from "./shopZone";
import { computeDaySummary } from "@/services/summaryService";
import { buildReport } from "@/services/reportService";
import { summaryStatement } from "./reportSummary";
import { fmtMoneyPlain as money } from "./format";
import { escHtml, tgMessage, tgSection, tgTable } from "./telegramFormat";

/** The shop's send-only Telegram bot: it posts the live transaction feed and a daily
 *  report to chats the owner picks (themselves, a staff group, a channel) and never
 *  answers anything. Separate from each person's own interactive bot.
 *
 *  Kept in SystemSetting under its own key. The settings API leaves this key out, so the
 *  bot token is only ever read here and by the owner-only reports route. */
export const TELEGRAM_REPORTS_KEY = "telegram_reports";

export interface ReportTarget {
  chatId: string;
  name: string;
  /** Each sale, top-up, transfer… as it is saved. */
  live: boolean;
  /** The end-of-day summary at dailyTime. */
  daily: boolean;
}

export interface TelegramReports {
  enabled: boolean;
  botToken: string | null;
  botUsername: string | null;
  /** "HH:MM", on the shop's own clock. */
  dailyTime: string;
  targets: ReportTarget[];
  /** The business date the daily report last went out for, so it goes once a day. */
  lastDailySent: string | null;
  /** Failed attempts for one day's report, so a broken chat is retried a few times
   *  and then left alone instead of being retried every minute all day. Internal:
   *  the settings route does not show it, and saving the settings clears it. */
  dailyFailures?: { date: string; count: number };
}

export const DEFAULT_TELEGRAM_REPORTS: TelegramReports = {
  enabled: false, botToken: null, botUsername: null, dailyTime: "21:00", targets: [], lastDailySent: null,
};

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** How many times one day's report is attempted before it is given up on. */
export const MAX_DAILY_ATTEMPTS = 5;

export function parseTelegramReports(raw: unknown): TelegramReports {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<TelegramReports>;
  // One entry per chat: the same chat listed twice would get every message twice.
  // Duplicates are merged, keeping the first name and either kind of message.
  const byChat = new Map<string, ReportTarget>();
  if (Array.isArray(v.targets)) {
    for (const t of v.targets) {
      if (!t || typeof t.chatId !== "string" || !t.chatId.trim()) continue;
      const chatId = t.chatId.trim();
      const held = byChat.get(chatId);
      if (held) {
        held.live = held.live || Boolean(t.live);
        held.daily = held.daily || Boolean(t.daily);
        if (!held.name) held.name = String(t.name ?? "").slice(0, 60);
      } else {
        byChat.set(chatId, { chatId, name: String(t.name ?? "").slice(0, 60), live: Boolean(t.live), daily: Boolean(t.daily) });
      }
    }
  }
  const failures = v.dailyFailures;
  return {
    enabled: Boolean(v.enabled),
    botToken: typeof v.botToken === "string" && v.botToken ? v.botToken : null,
    botUsername: typeof v.botUsername === "string" ? v.botUsername : null,
    dailyTime: typeof v.dailyTime === "string" && TIME_PATTERN.test(v.dailyTime) ? v.dailyTime : DEFAULT_TELEGRAM_REPORTS.dailyTime,
    targets: [...byChat.values()].slice(0, 10),
    lastDailySent: typeof v.lastDailySent === "string" && isValidBusinessDate(v.lastDailySent) ? v.lastDailySent : null,
    ...(failures && typeof failures.date === "string" && isValidBusinessDate(failures.date)
      && Number.isInteger(failures.count) && failures.count > 0
      ? { dailyFailures: { date: failures.date, count: failures.count } }
      : {}),
  };
}

export async function loadTelegramReports(businessId: string): Promise<TelegramReports> {
  const row = await prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: TELEGRAM_REPORTS_KEY } } });
  try {
    return parseTelegramReports(row ? JSON.parse(row.value) : undefined);
  } catch {
    return { ...DEFAULT_TELEGRAM_REPORTS };
  }
}

const laterDate = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);

/** Saves the settings without ever moving lastDailySent backwards, and without
 *  overwriting a change made at the same moment (the scheduler claiming today's
 *  report while the owner saves): the write only lands on the value that was read,
 *  otherwise it reads again and retries. */
export async function saveTelegramReports(businessId: string, value: TelegramReports) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: TELEGRAM_REPORTS_KEY } } });
    if (!row) {
      try {
        await prisma.systemSetting.create({ data: { businessId, key: TELEGRAM_REPORTS_KEY, value: JSON.stringify(value) } });
        return;
      } catch {
        continue; // Someone created it first; go round and update that row.
      }
    }
    let current: TelegramReports;
    try { current = parseTelegramReports(JSON.parse(row.value)); } catch { current = { ...DEFAULT_TELEGRAM_REPORTS }; }
    const json = JSON.stringify({ ...value, lastDailySent: laterDate(current.lastDailySent, value.lastDailySent) });
    if (json === row.value) return;
    const written = await prisma.systemSetting.updateMany({
      where: { businessId, key: TELEGRAM_REPORTS_KEY, value: row.value },
      data: { value: json },
    });
    if (written.count === 1) return;
  }
  throw new Error("Telegram report settings changed while saving; try again");
}

/** Sends to every chat that wants this kind of message. Returns, per chat, whether it
 *  went, so the test button can say which chat ID is wrong. */
export async function sendToTargets(
  cfg: TelegramReports,
  kind: "live" | "daily" | "all",
  text: string
): Promise<{ chatId: string; name: string; ok: boolean; error?: string }[]> {
  if (!cfg.botToken) return [];
  const targets = cfg.targets.filter((t) => kind === "all" || t[kind]);
  return Promise.all(targets.map(async (t) => {
    try {
      await sendMessageWith(cfg.botToken!, t.chatId, text);
      return { chatId: t.chatId, name: t.name, ok: true };
    } catch (e) {
      return { chatId: t.chatId, name: t.name, ok: false, error: e instanceof Error ? e.message : "failed" };
    }
  }));
}

/** The live feed for the reports bot. Fire-and-forget, like the per-person feed. */
export function notifyReportTargets(businessId: string, text: string): void {
  (async () => {
    const cfg = await loadTelegramReports(businessId);
    if (!cfg.enabled || !cfg.botToken) return;
    const results = await sendToTargets(cfg, "live", text);
    for (const r of results) if (!r.ok) console.error(`[telegram reports] live to ${r.chatId}: ${r.error}`);
  })().catch((e) => console.error("[telegram reports] live feed failed:", e));
}

/** A business date (YYYY-MM-DD) as DD/MM/YYYY, the way the report heads it. */
export function formatReportDate(date: string): string {
  if (!isValidBusinessDate(date)) return date;
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

/** One day's figures, all money in minor units of `currency` (wallets keep their own). */
export interface DailyReportFigures {
  businessName: string;
  /** The one branch's name when the shop has a single branch; null when the figures
   *  cover every branch, which the heading then says. */
  branchName: string | null;
  date: string;
  currency: string;
  shown: { sales: boolean; service: boolean };
  income: { sales: bigint; service: bigint; other: bigint };
  expense: { sales: bigint; service: bigint; bill: bigint; other: bigint };
  repairs: { received: number; finished: number };
  wallets: { name: string; currency: string; balance: bigint }[];
  /** Outstanding now (when the report is sent), not at the end of `date`. */
  creditOutstanding: bigint;
  payableOutstanding: bigint;
}

const LABELS: Record<AppLanguage, Record<string, string>> = {
  mm: {
    title: "နေ့စဉ် အစီရင်ခံစာ", allBranches: "ဆိုင်ခွဲ အားလုံး",
    income: "ဝင်ငွေ", sales: "အရောင်း", service: "ဝန်ဆောင်မှု", otherIncome: "အခြား ဝင်ငွေ", totalIncome: "ဝင်ငွေ စုစုပေါင်း",
    expense: "ထွက်ငွေ", salesCost: "အရောင်း ကုန်ကျစရိတ်", serviceCost: "ဝန်ဆောင်မှု ကုန်ကျစရိတ်",
    billExpense: "ဘေလ် ထွက်ငွေ", otherExpense: "အခြား ထွက်ငွေ", totalExpense: "ထွက်ငွေ စုစုပေါင်း",
    netProfit: "အသားတင် အမြတ်", netLoss: "အသားတင် အရှုံး",
    repairsReceived: "ပြင်ဆင်မှု လက်ခံ", finished: "ပြီး", repairs: "ပြင်ဆင်မှု", received: "လက်ခံ", result: "ရလဒ်",
    current: "လက်ရှိ အခြေအနေ", wallets: "Wallet များ", noWallets: "Wallet မရှိပါ",
    credit: "ဖောက်သည် အကြွေး", payable: "ပေးသွင်းသူ ပေးရန်",
  },
  en: {
    title: "Daily report", allBranches: "All branches",
    income: "Income", sales: "Sales", service: "Service", otherIncome: "Other income", totalIncome: "Total income",
    expense: "Expense", salesCost: "Sales costs", serviceCost: "Service costs",
    billExpense: "Bill expenses", otherExpense: "Other expense", totalExpense: "Total expense",
    netProfit: "Net profit", netLoss: "Net loss",
    repairsReceived: "Repairs received", finished: "finished", repairs: "Repairs", received: "Received", result: "Result",
    current: "Current balances", wallets: "Wallets", noWallets: "No wallets",
    credit: "Customers owe", payable: "Owed to suppliers",
  },
  th: {
    title: "รายงานประจำวัน", allBranches: "ทุกสาขา",
    income: "รายรับ", sales: "ขาย", service: "บริการ", otherIncome: "รายรับอื่น", totalIncome: "รวมรายรับ",
    expense: "รายจ่าย", salesCost: "ต้นทุนขาย", serviceCost: "ต้นทุนบริการ",
    billExpense: "ค่าใช้จ่ายบิล", otherExpense: "รายจ่ายอื่น", totalExpense: "รวมรายจ่าย",
    netProfit: "กำไรสุทธิ", netLoss: "ขาดทุนสุทธิ",
    repairsReceived: "รับซ่อม", finished: "เสร็จ", repairs: "งานซ่อม", received: "รับเข้า", result: "ผลลัพธ์",
    current: "ยอดปัจจุบัน", wallets: "กระเป๋าเงิน", noWallets: "ไม่มีกระเป๋าเงิน",
    credit: "ลูกหนี้ค้างชำระ", payable: "ค้างจ่ายผู้จำหน่าย",
  },
};

/** The daily report as a Telegram message, in the house style: bold title and
 *  divider, then each part in its own box — income, expense, the result,
 *  repairs, and the balances as they stand — with amounts right-aligned in a
 *  monospace column. Totals and net are added up here from the lines shown, so
 *  the message always adds up as printed. Written in the shop's language (from
 *  its currency, as the other Telegram notices are). */
export function formatDailyReport(f: DailyReportFigures): string {
  const t = LABELS[currencyLanguage(f.currency)];
  const parts = (["sales", "service"] as const).filter((k) => f.shown[k]);
  const amt = (v: bigint, currency = f.currency) => `${money(v)} ${currency}`;
  const incomeTotal = parts.reduce((sum, k) => sum + f.income[k], f.income.other);
  const expenseTotal = parts.reduce((sum, k) => sum + f.expense[k], f.expense.bill + f.expense.other);
  const net = incomeTotal - expenseTotal;

  const income = tgSection(t.income, tgTable([
    ...parts.map((k): [string, string] => [t[k], amt(f.income[k])]),
    [t.otherIncome, amt(f.income.other)],
    [t.totalIncome, amt(incomeTotal)],
  ]));
  const expense = tgSection(t.expense, tgTable([
    // The expense side of a part is what it cost (goods at cost, service costs),
    // not the part's takings again, so it is labelled as a cost.
    ...parts.map((k): [string, string] => [k === "sales" ? t.salesCost : t.serviceCost, amt(f.expense[k])]),
    [t.billExpense, amt(f.expense.bill)],
    [t.otherExpense, amt(f.expense.other)],
    [t.totalExpense, amt(expenseTotal)],
  ]));
  // A loss is named as a loss and shown without a second, minus, sign.
  const result = tgSection(t.result,
    `<b>${escHtml(net >= 0n ? t.netProfit : t.netLoss)}: ${escHtml(amt(net >= 0n ? net : -net))}</b>`);
  const repairs = tgSection(t.repairs, tgTable([
    [t.received, String(f.repairs.received)],
    [t.finished, String(f.repairs.finished)],
  ]));
  const current = tgSection(t.current, tgTable([
    ...(f.wallets.length
      ? [[t.wallets, ""] as [string, string],
         ...f.wallets.map((w): [string, string] => [`  ${w.name}`, amt(w.balance, w.currency)])]
      : [[t.noWallets, ""] as [string, string]]),
    [t.credit, amt(f.creditOutstanding)],
    [t.payable, amt(f.payableOutstanding)],
  ]));

  return tgMessage(
    f.businessName ? `${t.title} - ${f.businessName}` : t.title,
    `${formatReportDate(f.date)} - ${f.branchName ?? t.allBranches}`,
    [income, expense, result, repairs, current],
  );
}

/** One day's figures as a Telegram message: the day's income and expense by part of the
 *  shop (the same columns as the Reports daily summary, so sales and profit agree with
 *  it; voided sales, cancelled entries and the like are already excluded there) and its
 *  net profit or loss, then repairs, and the balances as they stand now. Every branch
 *  is included, and the heading says so (or names the shop's only branch). */
export async function buildDailyReport(businessId: string, date: string): Promise<string> {
  if (!isValidBusinessDate(date)) throw new Error(`Invalid report date: ${date}`);
  // The day's boundaries are the shop's own (Business.timezone, Asia/Yangon by
  // default), whoever calls this: the scheduler, the preview, or "send now".
  return inShopZone(businessId, async () => {
    const range = dateRangeUtc(date);
    const [business, branches, day, summary, wallets, repairsReceived, repairsFinished] = await Promise.all([
      prisma.business.findUnique({ where: { id: businessId }, select: { name: true } }),
      prisma.branch.findMany({ where: { businessId }, select: { name: true } }),
      buildReport(businessId, date, date),
      computeDaySummary(prisma, businessId, date),
      prisma.wallet.findMany({
        where: { businessId, deletedAt: null, active: true },
        select: { name: true, currency: true, currentBalance: true },
        orderBy: { name: "asc" },
      }),
      // Counted here rather than taken from the report, whose counts include jobs
      // that were cancelled: a cancelled job was not taken in or finished.
      prisma.repairJob.count({
        where: { businessId, deletedAt: null, status: { not: "CANCELLED" }, receivedAt: range },
      }),
      prisma.repairJob.count({
        where: { businessId, deletedAt: null, status: { not: "CANCELLED" }, completedAt: range },
      }),
    ]);
    const t = day.totals;
    const totals = summaryStatement(t);
    return formatDailyReport({
      businessName: business?.name ?? "",
      branchName: branches.length === 1 ? branches[0].name : null,
      date,
      currency: day.currency,
      shown: { sales: day.shown.sales, service: day.shown.service },
      income: { sales: t.inc.sales, service: t.inc.service, other: totals.otherIncome },
      expense: { sales: t.exp.sales, service: t.exp.service, bill: totals.billExpense, other: totals.otherExpense },
      repairs: { received: repairsReceived, finished: repairsFinished },
      wallets: wallets.map((w: { name: string; currency: string; currentBalance: bigint }) => ({ name: w.name, currency: w.currency, balance: w.currentBalance })),
      creditOutstanding: summary.credit.outstanding,
      payableOutstanding: summary.payable.outstanding,
    });
  });
}

/** Some runtimes print midnight as "24:00"; on the shop's clock that is "00:00" of
 *  the new day, and reading it as later than every dailyTime would send the new
 *  day's (empty) report at midnight and mark the day done. */
export function normalizeShopClock(time: string): string {
  return time.startsWith("24:") ? `00:${time.slice(3)}` : time;
}

/** Which day's report is due now, if any. Normally today's, once dailyTime has come
 *  and it has not gone yet. A day that was missed altogether (the server was down at
 *  dailyTime and came back the next day) is sent as yesterday's report instead of
 *  being lost; only the most recent missed day, and only once reports have gone
 *  before, so switching the bot on does not immediately send yesterday's. */
export function dueDailyReportDate(
  cfg: Pick<TelegramReports, "enabled" | "dailyTime" | "targets" | "lastDailySent">,
  date: string,
  time: string
): string | null {
  if (!cfg.enabled || !cfg.targets.some((t) => t.daily)) return null;
  const yesterday = addDays(date, -1);
  if (cfg.lastDailySent && cfg.lastDailySent < yesterday) return yesterday;
  if (normalizeShopClock(time) >= cfg.dailyTime && cfg.lastDailySent !== date
    && !(cfg.lastDailySent && cfg.lastDailySent > date)) return date;
  return null;
}

/** The shop's clock: today's business date and the time now as "HH:MM". */
function shopNow(): { date: string; time: string } {
  return { date: todayBusinessDate(), time: normalizeShopClock(shopClock()) };
}

/** Called every minute: sends each shop's daily report once its time has come today.
 *  One shop failing never holds up the others. */
export async function runDueDailyReports() {
  const rows = await prisma.systemSetting.findMany({ where: { key: TELEGRAM_REPORTS_KEY } });
  // Each shop by its own clock: a shop in Bangkok gets its report at its time, for its day.
  for (const row of rows) {
    try {
      await inShopZone(row.businessId, () => sendDueDailyReport(row));
    } catch (e) {
      console.error(`[telegram reports] daily report for ${row.businessId} failed:`, e);
    }
  }
}

async function sendDueDailyReport(row: { businessId: string; value: string }) {
  const { date, time } = shopNow();
  let cfg: TelegramReports;
  try { cfg = parseTelegramReports(JSON.parse(row.value)); } catch { return; }
  if (!cfg.botToken) return;
  const dueDate = dueDailyReportDate(cfg, date, time);
  if (!dueDate) return;

  // Claimed before sending, by writing lastDailySent only over the exact value just
  // read: a second process, or the owner saving settings at the same moment, loses
  // the race and this report still goes out exactly once.
  const claimed: TelegramReports = {
    ...cfg,
    lastDailySent: dueDate,
    ...(cfg.dailyFailures?.date === dueDate ? { dailyFailures: cfg.dailyFailures } : { dailyFailures: undefined }),
  };
  const claimedJson = JSON.stringify(claimed);
  const claim = await prisma.systemSetting.updateMany({
    where: { businessId: row.businessId, key: TELEGRAM_REPORTS_KEY, value: row.value },
    data: { value: claimedJson },
  });
  if (claim.count !== 1) return; // Changed under us; the next tick reads it afresh.

  try {
    const text = await buildDailyReport(row.businessId, dueDate);
    const results = await sendToTargets(cfg, "daily", text);
    const failed = results.filter((r) => !r.ok);
    for (const r of failed) console.error(`[telegram reports] daily to ${r.chatId}: ${r.error}`);
    if (results.length > 0 && failed.length === results.length) {
      await releaseDailyReport(row.businessId, claimedJson, cfg, dueDate);
    } else if (cfg.dailyFailures) {
      // It went (to at least one chat, so it is not retried and nobody gets it
      // twice); forget the earlier failures. Only over our own claim, so a
      // settings save in the meantime is not overwritten.
      await prisma.systemSetting.updateMany({
        where: { businessId: row.businessId, key: TELEGRAM_REPORTS_KEY, value: claimedJson },
        data: { value: JSON.stringify({ ...claimed, dailyFailures: undefined }) },
      });
    }
  } catch (e) {
    console.error("[telegram reports] daily report failed:", e);
    await releaseDailyReport(row.businessId, claimedJson, cfg, dueDate);
  }
}

/** Puts a failed report back to unsent so the next tick tries again, counting the
 *  attempt. After MAX_DAILY_ATTEMPTS the claim stands and the day is given up on,
 *  rather than a permanently wrong chat ID being retried every minute. */
async function releaseDailyReport(businessId: string, claimedJson: string, cfg: TelegramReports, dueDate: string) {
  const attempts = (cfg.dailyFailures?.date === dueDate ? cfg.dailyFailures.count : 0) + 1;
  if (attempts >= MAX_DAILY_ATTEMPTS) {
    console.error(`[telegram reports] giving up on the ${dueDate} report after ${attempts} attempts`);
    return;
  }
  await prisma.systemSetting.updateMany({
    where: { businessId, key: TELEGRAM_REPORTS_KEY, value: claimedJson },
    data: { value: JSON.stringify({ ...cfg, dailyFailures: { date: dueDate, count: attempts } }) },
  });
}
