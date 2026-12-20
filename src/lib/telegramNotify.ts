import { prisma } from "./prisma";
import { sendMessage, withBotToken } from "./telegram";
import { businessCurrency } from "@/services/currencyService";
import { notifyReportTargets } from "./telegramReports";
import { REPAIR_STATUS_MM } from "./repairStatus";
import { currencyLanguage } from "./currency";
import { inShopUnits, translateNotice } from "./telegramNoticeText";
import { noticeToPush, sendPush } from "./pushSend";
import { fmtMoneyPlain } from "./format";

// Live audit feed over Telegram: after a Sale / 3D / Transfer / Withdraw /
// Income & Expense / Exchange transaction is committed, push a short summary
// to every linked user who can view the audit log, and to the person who did it, so a
// Service Tech without the audit log still gets a log of their own work on their own bot.
//
// Fire-and-forget by design: callers should NOT await this — the HTTP
// response (or the bot's own confirmation message) must not wait on Telegram
// delivery. Recipients are messaged in parallel, and every failure is caught
// internally so a bad send can never surface as an unhandled rejection or
// affect the transaction that already committed.
//
// The same notice goes out as a system pop-up (Web Push, pushSend.ts) to the devices that turned
// it on, for the people whose role has `push.perm` (the audit log unless a caller says
// otherwise), never to the person who did it.
export interface FeedPush {
  /** Who may get the pop-up; audit.view when not given. */
  perm?: string;
  /** The screen the pop-up opens. */
  url?: string;
}

export function notifyAuditFeed(businessId: string, raw: string, excludeChatId?: string, actorUserId?: string, push: FeedPush = {}): void {
  (async () => {
    // Amounts written without a currency are in the shop's main one, filled in here.
    const text = forShop(raw, await businessCurrency(businessId));
    // The shop's send-only reports bot gets the same feed, in the chats set up for it.
    notifyReportTargets(businessId, text);
    pushFeed(businessId, text, push, excludeChatId, actorUserId);
    await run(businessId, text, excludeChatId, actorUserId);
  })().catch((e) => console.error("[telegram notify] failed:", e));
}

function pushFeed(businessId: string, text: string, push: FeedPush, excludeChatId?: string, actorUserId?: string) {
  (async () => {
    // Done from the bot, the person is known by their chat.
    const actor = actorUserId ?? (excludeChatId
      ? (await prisma.user.findFirst({ where: { businessId, telegramChatId: excludeChatId }, select: { id: true } }))?.id
      : undefined);
    await sendPush(businessId, noticeToPush(text, push.url ?? "/audit"), { perm: push.perm ?? "audit.view", exceptUserId: actor });
  })().catch((e) => console.error("[push notify] failed:", e));
}

/** Stands for the shop's main currency in a notice until notifyAuditFeed sends it. */
const MAIN_CURRENCY = "{{shop-currency}}";

/** A notice with its amounts in the shop's main currency. */
export const inShopCurrency = (raw: string, currency: string) => raw.split(MAIN_CURRENCY).join(currency);

/** A notice as the shop reads it: its amounts in the shop's main currency and its labels in
 *  that currency's language (THB Thai, USD English; an MMK shop's stay in Myanmar). */
export const forShop = (raw: string, currency: string) =>
  translateNotice(inShopUnits(inShopCurrency(raw, currency), currency), currencyLanguage(currency));

async function run(businessId: string, text: string, excludeChatId?: string, actorUserId?: string) {
  const users = await prisma.user.findMany({
    where: { businessId, active: true, deletedAt: null, telegramChatId: { not: null }, telegramBotToken: { not: null } },
    include: { role: true },
  });
  const recipients = users.filter((u) => {
    if (u.telegramChatId === excludeChatId) return false; // already got a direct confirmation
    if (u.id === actorUserId) return true;
    try {
      const perms: string[] = JSON.parse(u.role.permissions);
      return perms.includes("audit.view");
    } catch (e) {
      // One corrupt Role.permissions row must not silence the feed for everyone else.
      console.error(`[telegram notify] bad permissions JSON for role ${u.roleId}:`, e);
      return false;
    }
  });
  // Each recipient reads this over their OWN bot, so each send runs with that
  // recipient's own token as the active Telegram client.
  await Promise.all(
    recipients.map((u) => withBotToken(u.telegramBotToken!, () => sendMessage(u.telegramChatId!, text)))
  );
}

/** Plain money with the shop-currency placeholder unless a currency is named. */
const money = (minor: bigint | string, currency = MAIN_CURRENCY) => fmtMoneyPlain(minor, currency);

function noteLine(note?: string | null) {
  return note?.trim() ? `\n\nမှတ်ချက်: ${note.trim()}` : "";
}

/** How many lines are named before the rest are summed up.
 *
 *  A basket of thirty items would make the feed unreadable and Telegram would split the
 *  message, so a long sale is named down to a point and then counted. */
const ITEMS_SHOWN = 8;

/** What was sold, one line each.
 *
 *  A total on its own tells nobody what left the shelf, which is the first thing an owner
 *  reading the feed on their phone wants to know. */
export function itemLines(items: { name: string; quantity: number }[]): string {
  if (items.length === 0) return "";
  const shown = items.slice(0, ITEMS_SHOWN).map((i) => `- ${i.name} × ${i.quantity}`);
  const rest = items.length - ITEMS_SHOWN;
  if (rest > 0) shown.push(`- …နောက်ထပ် ${rest} မျိုး`);
  return `\n${shown.join("\n")}`;
}

export function saleNotice(opts: {
  txnNo: string;
  total: bigint;
  profit: bigint;
  createdByName: string;
  items?: { name: string; quantity: number }[];
  notes?: string | null;
}) {
  return [
    `အရောင်း ${opts.txnNo}`,
    ...(opts.items?.length ? ["", "ပစ္စည်းများ", itemLines(opts.items).trim()] : []),
    "",
    `စုစုပေါင်း: ${money(opts.total)}`,
    `အမြတ်: ${money(opts.profit)}`,
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n") + noteLine(opts.notes);
}

export function billerNotice(opts: {
  txnNo: string;
  kind: string;
  billerName: string;
  faceAmount: bigint;
  cashAmount: bigint;
  profit: bigint;
  balanceAfter: bigint;
  createdByName: string;
}) {
  const what = opts.kind === "TOPUP" ? "ဘေလက်ကျန် ဝယ်" : opts.kind === "SALE" ? "ဖုန်းဘေ ရောင်း" : "ဘေလက်ကျန် ပြင်";
  return [
    `${what} ${opts.txnNo}`,
    "",
    `ပမာဏ: ${money(opts.faceAmount)}`,
    `ငွေသား: ${money(opts.cashAmount)}`,
    `အမြတ်: ${money(opts.profit)}`,
    `လက်ရှိ ဘေလက်ကျန်: ${money(opts.balanceAfter)}`,
    "",
    `အမည်: ${opts.billerName}`,
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n");
}

export function moneyServiceNotice(opts: { kind: string; txnNo: string; accountName: string; cashName: string; amount: bigint; fee: bigint; customer?: string | null; createdByName: string }) {
  const what = opts.kind === "TRANSFER" ? "ငွေလွဲပေး" : "ငွေထုတ်ပေး";
  const flow = opts.kind === "TRANSFER" ? `${opts.cashName} ← ငွေသား · ${opts.accountName} မှ လွဲ` : `${opts.accountName} ထဲ ဝင် · ${opts.cashName} မှ ငွေသား ပေး`;
  return [
    `${what} ${opts.txnNo}`,
    "",
    `ပမာဏ: ${money(opts.amount)}`,
    `ခ: ${money(opts.fee)}`,
    flow,
    "",
    ...(opts.customer ? [`ဖောက်သည်: ${opts.customer}`] : []),
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n");
}

export function transferNotice(opts: { txnNo: string; sourceName: string; destName: string; sourceAmount: bigint; sourceCurrency: string; destAmount: bigint; destCurrency: string; createdByName: string; notes?: string | null }) {
  const amount = opts.sourceCurrency === opts.destCurrency
    ? money(opts.sourceAmount, opts.sourceCurrency)
    : `${money(opts.sourceAmount, opts.sourceCurrency)} → ${money(opts.destAmount, opts.destCurrency)}`;
  return [
    `ငွေလွှဲ ${opts.txnNo}`,
    "",
    `မှ: ${opts.sourceName}`,
    `သို့: ${opts.destName}`,
    `ပမာဏ: ${amount}`,
    "",
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n") + noteLine(opts.notes);
}

export function incomeExpenseNotice(opts: { txnNo: string; type: string; categoryName: string; amount: bigint; currency: string; createdByName: string; description?: string | null }) {
  const label = opts.type === "INCOME" ? "ဝင်ငွေ" : opts.type === "WITHDRAW" ? "ငွေထုတ်" : "ထွက်ငွေ";
  return [
    `${label} ${opts.txnNo}`,
    "",
    `အမျိုးအစား: ${opts.categoryName}`,
    `ပမာဏ: ${money(opts.amount, opts.currency)}`,
    "",
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n") + noteLine(opts.description);
}

export function creditPayableNotice(opts: { kind: "credit" | "payable"; txnNo: string; partyName: string; amount: bigint; currency: string; createdByName: string }) {
  const label = opts.kind === "credit" ? "အကြွေး ကောက်ပြီး" : "ပေးရန်ငွေ ချေပြီး";
  return [
    `${label} ${opts.txnNo}`,
    "",
    `အမည်: ${opts.partyName}`,
    `ပမာဏ: ${money(opts.amount, opts.currency)}`,
    "",
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n");
}

export function newCreditNotice(opts: { txnNo: string; customerName: string; amount: bigint; currency: string; createdByName: string; notes?: string | null }) {
  return [
    `အကြွေးသစ် ${opts.txnNo}`,
    "",
    `ဖောက်သည်: ${opts.customerName}`,
    `ပမာဏ: ${money(opts.amount, opts.currency)}`,
    "",
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n") + noteLine(opts.notes);
}

/** Sent after a REVERSE action — different verb, includes the required reason. */
export function reversalNotice(opts: { icon: string; label: string; txnNo: string; reason: string; createdByName: string }) {
  return [
    `${opts.label} ပြန်ဖျက်ပြီး ${opts.txnNo}`,
    "",
    `အကြောင်းရင်း: ${opts.reason}`,
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n");
}

// Written in Myanmar, statuses as printed on the voucher; forShop puts a notice into the
// shop's language when it is sent.
const statusLabel = (s: string) => REPAIR_STATUS_MM[s] ?? s;

/** Stock movement reasons (stockReasons.ts, plus the plain in/adjust labels) in Myanmar. */
const STOCK_LABEL_MM: Record<string, string> = {
  "Used for repair": "ပြင်ဆင်မှုတွင် သုံး",
  "Damaged": "ပျက်စီး",
  "Error / count correction": "အရေအတွက် ပြင်ဆင်",
  "Returned to supplier": "ပေးသွင်းသူထံ ပြန်ပေး",
  "Returned back to stock": "Stock ထဲ ပြန်ထည့်",
  "Other": "အခြား",
  "Stock in": "Stock အဝင်",
  "Adjustment": "Stock ပြင်ဆင်",
};

/** The repair fields every repair alert shows. */
export interface RepairForNotice {
  jobNo: string; deviceBrand: string; deviceModel: string; problem: string;
  customerName?: string | null; customerPhone?: string | null;
  estimatedCost: bigint; finalCost?: bigint | null; depositAmount?: bigint; paidAmount?: bigint;
}

const ks = (minor: bigint) => `${money(minor, "").trim()} Ks`;

/** One detail per line, so it reads at a glance on a phone:
 *  job · status, device, customer, problem, amount, then who did it. */
function repairLines(job: RepairForNotice, amountLine: string) {
  const customer = [job.customerName?.trim(), job.customerPhone?.trim()].filter(Boolean).join(" · ");
  return [
    `${job.deviceBrand} ${job.deviceModel}`.trim(),
    customer ? `ဖောက်သည်: ${customer}` : "",
    job.problem?.trim() ? `ပြဿနာ: ${job.problem.trim()}` : "",
    amountLine,
  ].filter(Boolean).join("\n");
}

/** A phone taken in for repair. */
export function repairNewNotice(job: RepairForNotice & { createdByName: string }) {
  const amount = `ပမာဏ: ${ks(job.estimatedCost)}` + (job.depositAmount && job.depositAmount > 0n ? ` · စရံ ${ks(job.depositAmount)}` : "");
  return [
    `ပြင်ဆင်မှု ${job.jobNo} · အသစ်`,
    "",
    repairLines(job, amount),
    "",
    "အခြေအနေ: လက်ခံပြီး",
    `လုပ်သူ: ${job.createdByName}`,
  ].join("\n");
}

/** A repair moving from one status to the next, or paid. */
export function repairStatusNotice(job: RepairForNotice & {
  from: string; to: string; paidNow?: bigint; createdByName: string; notes?: string | null;
}) {
  const charge = job.finalCost && job.finalCost > 0n ? job.finalCost : job.estimatedCost;
  const paid = job.paidAmount ?? 0n;
  const due = charge - paid;
  const amount = `ပမာဏ: ${ks(charge)}` +
    (paid > 0n ? ` · ပေးပြီး ${ks(paid)}` : "") +
    (due > 0n && paid > 0n ? ` · ကျန် ${ks(due)}` : "") +
    (job.paidNow && job.paidNow > 0n ? `\nယခုပေး: ${ks(job.paidNow)}` : "");
  return [
    `ပြင်ဆင်မှု ${job.jobNo} · ${statusLabel(job.to)}`,
    "",
    repairLines(job, amount),
    "",
    job.from === job.to ? `အခြေအနေ: ${statusLabel(job.to)}` : `အခြေအနေ: ${statusLabel(job.from)} → ${statusLabel(job.to)}`,
    `လုပ်သူ: ${job.createdByName}`,
  ].join("\n") + (job.notes?.trim() ? `\n\nမှတ်ချက်: ${job.notes.trim()}` : "");
}

/** A stock movement entered by hand: in, out, used for repair, correction. */
export function stockMoveNotice(opts: {
  itemName: string; label: string; quantity: number; qtyAfter: number; createdByName: string; detail?: string | null;
}) {
  const sign = opts.quantity > 0 ? `+${opts.quantity}` : String(opts.quantity);
  return [
    `Stock · ${STOCK_LABEL_MM[opts.label] ?? opts.label}`,
    "",
    `ပစ္စည်း: ${opts.itemName}`,
    `အရေအတွက်: ${sign}`,
    `လက်ကျန်: ${opts.qtyAfter}`,
    "",
    `လုပ်သူ: ${opts.createdByName}`,
  ].join("\n") + noteLine(opts.detail);
}

/** An order a customer sent from the Online Shop. */
export function onlineOrderNotice(opts: {
  orderNo: string; customerName: string; customerPhone: string; address?: string | null; note?: string | null;
  lines: { name: string; quantity: number; unitPrice: bigint }[]; total: bigint;
}) {
  return [
    `Online အော်ဒါ ${opts.orderNo} · အသစ်`,
    "",
    `ဖောက်သည်: ${opts.customerName}`,
    `ဖုန်း: ${opts.customerPhone}`,
    ...(opts.address?.trim() ? [`လိပ်စာ: ${opts.address.trim()}`] : []),
    "",
    "ပစ္စည်းများ",
    ...opts.lines.map((l) => `- ${l.name} × ${l.quantity} = ${money(l.unitPrice * BigInt(l.quantity))}`),
    "",
    `စုစုပေါင်း: ${money(opts.total)}`,
  ].join("\n") + noteLine(opts.note);
}
