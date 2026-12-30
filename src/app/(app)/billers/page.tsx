"use client";

import { shopZone } from "@/lib/dates";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/client";
import { useAttemptRef } from "@/lib/useAttemptRef";
import { roundUpBill } from "@/lib/billRound";
import { canRecordOtherDay } from "@/lib/backdate";
import { OtherDayConfirm } from "@/components/OtherDayConfirm";
import { todayDate } from "@/components/DayPicker";
import { fmtMoney, fmtDateTime } from "@/lib/format";
import { Button, Card, Empty, Input, Modal, Select, Spinner, Table, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { PageHeader } from "@/components/PageHeader";
import { BrandChip, BillerKindTag } from "@/components/BrandChip";
import { LogoPicker, ColorPicker } from "@/components/LogoPicker";
import type { CardReportRow, CardTally } from "@/lib/billerCards";
import { channelOfSale } from "@/lib/billerChannel";
import { printElement } from "@/lib/printReceipt";

interface Biller {
  id: string; name: string; type: string; currency: string;
  currentBalance: string; active: boolean; notes?: string; logoUrl?: string | null; color?: string | null;
  sellPercent: number; refillPercent: number; refillMode: RefillMode;
}
/** On this device, float purchases go into expense without asking. */
const FLOAT_EXPENSE_KEY = "mahar.floatExpense";

interface Txn {
  id: string; txnNo: string; kind: string; billerId: string;
  faceAmount: string; cashAmount: string; profit: string; balanceAfter: string;
  customerPhone?: string; note?: string; createdAt: string; channel?: string | null;
  /** JSON {"1000": 2} when the sale was made by tapping cards. */
  cards?: string | null;
  voidedAt?: string | null; voidReason?: string | null;
  biller: { name: string; type: string; deletedAt?: string | null };
}
interface Wallet { id: string; name: string; currency: string; currentBalance: string }
interface AuditRow {
  id: string; txnNo: string; billerName: string; kind: string; delta: string;
  balanceBefore: string; balanceAfter: string; cashAmount: string; commission: string;
  walletName: string | null; customerPhone?: string | null; note?: string | null;
  actor: string | null; createdAt: string; voidedAt: string | null; voidReason: string | null;
}
interface ReportRow {
  billerId: string; name: string; opening: string; topups: string; sales: string;
  commission: string; adjustments: string; cashIn: string; cashOut: string;
  profit: string; count: number; closing: string; currentBalance: string;
}
const AUDIT_KIND_MM: Record<string, string> = { TOPUP: "လက်ကျန် ဖြည့်ခြင်း", SALE: "ရောင်းချခြင်း", ADJUST: "ပြင်ဆင်ခြင်း" };

const num = (v: string) => Number(v.replace(/,/g, "")) || 0;

interface Summary {
  soldFace: string; soldCash: string; soldCount: number;
  refillFace: string; refillCash: string; refillCount: number; profit: string;
  cards?: CardTally[];
}

/** "1,000 × 2 · 5,000 × 1" */
function cardsLabel(cards: Record<string, number>): string {
  return Object.entries(cards).sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([amount, n]) => `${Number(amount).toLocaleString("en-US")} × ${n}`).join(" · ");
}
function readCards(json?: string | null): Record<string, number> | null {
  if (!json) return null;
  try { return JSON.parse(json) as Record<string, number>; } catch { return null; }
}

/** Today in the shop's own time zone, as YYYY-MM-DD for the date picker. */
function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: shopZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** "+2%" / "−3%"; empty when there is no percentage. */
type RefillMode = "BONUS" | "DISCOUNT";

/** One line on the card saying what the biller's deal is. */
function dealLabel(b: Biller): string[] {
  const out: string[] = [];
  if (b.sellPercent) out.push(`Sell: ${b.sellPercent}% back`);
  if (b.refillPercent) out.push(b.refillMode === "BONUS" ? `Refill: +${b.refillPercent}% bonus` : `Refill: −${b.refillPercent}% off`);
  return out;
}

const KIND_LABEL: Record<string, string> = {
  TOPUP: "Bought float",
  SALE: "Sold top-up",
  ADJUST: "Adjustment",
};

export default function BillersPage() {
  const cur = useCurrency();
  const [billers, setBillers] = useState<Biller[] | null>(null);
  const [totalFloat, setTotalFloat] = useState("0");
  const [txns, setTxns] = useState<Txn[]>([]);
  // The day's history, one kind at a time: what was sold, what float was bought, or all.
  const [filter, setFilter] = useState("");
  const [historyKind, setHistoryKind] = useState<"SALE" | "TOPUP" | "ALL">("SALE");
  // Balance audit + range report.
  const [auditFrom, setAuditFrom] = useState(() => `${today().slice(0, 8)}01`);
  const [auditTo, setAuditTo] = useState(today);
  const [auditKind, setAuditKind] = useState("");
  const [auditQ, setAuditQ] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(20);
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [reportRows, setReportRows] = useState<ReportRow[]>([]);
  const [reportTotals, setReportTotals] = useState<ReportRow | null>(null);
  useEffect(() => {
    const fit = () => setAuditPageSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // A new audit filter starts again at page 1 (adjusted during render, not in an effect,
  // so the fetch below only ever runs for the reset page).
  const auditResetKey = JSON.stringify([auditFrom, auditTo, auditKind, auditQ, filter, auditPageSize]);
  const [prevAuditResetKey, setPrevAuditResetKey] = useState(auditResetKey);
  if (prevAuditResetKey !== auditResetKey) {
    setPrevAuditResetKey(auditResetKey);
    setAuditPage(1);
  }
  useEffect(() => {
    const params = new URLSearchParams({ from: auditFrom, to: auditTo, page: String(auditPage), pageSize: String(auditPageSize) });
    if (filter) params.set("billerId", filter);
    if (auditKind) params.set("kind", auditKind);
    if (auditQ.trim()) params.set("q", auditQ.trim());
    const t = setTimeout(() => {
      api<{ rows: AuditRow[]; total: number; report: ReportRow[]; totals: ReportRow }>(`/api/v1/billers/audit?${params}`)
        .then((d) => { setAuditRows(d.rows); setAuditTotal(d.total); setReportRows(d.report); setReportTotals(d.totals); })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [auditFrom, auditTo, auditKind, auditQ, filter, auditPage, auditPageSize]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [date, setDate] = useState(today);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [voiding, setVoiding] = useState<Txn | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [rating, setRating] = useState<Biller | null>(null);
  const [rates, setRates] = useState({ name: "", type: "TOPUP_CARD", sellPercent: "", refillPercent: "", refillMode: "DISCOUNT" as RefillMode, logoUrl: null as string | null, color: null as string | null });
  const [removing, setRemoving] = useState<Biller | null>(null);
  // After "Bought float": ask whether the cash paid goes into expense. "always" skips the question.
  const [floatAsk, setFloatAsk] = useState<{ id: string; txnNo: string; biller: string; cash: string } | null>(null);
  // Read once on first render; it only shows inside dialogs, never in the server-rendered page.
  const [floatAlways, setFloatAlways] = useState(() => {
    try { return typeof window !== "undefined" && localStorage.getItem(FLOAT_EXPENSE_KEY) === "always"; } catch { return false; }
  });
  const [rememberFloat, setRememberFloat] = useState(false);
  const [showNew, setShowNew] = useNewModal();
  const [busy, setBusy] = useState(false);
  // Editing a biller and correcting its balance are rare, so their buttons stay out of the
  // way until Edit at the top is pressed.
  const [editMode, setEditMode] = useState(false);
  const [trading, setTrading] = useState<{ biller: Biller; kind: string } | null>(null);
  const [trade, setTrade] = useState({ faceAmount: "", leftAmount: "", cashAmount: "", cashTouched: false, walletId: "", customerPhone: "", note: "", date: "", cards: {} as Record<string, number>, channel: "TOPUP" as "ELOAD" | "TOPUP" });
  // A day's trades added up and entered afterwards: the owner or an admin picks the day.
  const [askDate, setAskDate] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", type: "TOPUP_CARD", openingBalance: "", notes: "", sellPercent: "", refillPercent: "", refillMode: "DISCOUNT" as RefillMode, logoUrl: null as string | null, color: null as string | null });
  const { push } = useToast();
  const { hasPerm, me } = useAuth();
  // Top-up card amounts the shop sells: tapped to make up the sold amount. Editable by
  // whoever manages billers ("1000, 3000, 5000, 10000").
  const [cardAmounts, setCardAmounts] = useState<number[]>([]);
  // Cards each biller has on hand: the last count plus cards bought, less cards sold since.
  const [onHand, setOnHand] = useState<Record<string, Record<string, number>>>({});
  const [counting, setCounting] = useState<Biller | null>(null);
  // Card details stay folded away until tapped: the biller whose cards are open, and the
  // day's cards sold.
  const [cardsOpen, setCardsOpen] = useState<string | null>(null);
  const [soldCardsOpen, setSoldCardsOpen] = useState(false);
  // New biller: commission and notes folded away, so the form is just name, type and float.
  const [newMore, setNewMore] = useState(false);
  // Billers as cards or as a table (rows and columns, like Excel); remembered on this device.
  const [billerView, setBillerView] = useState<"cards" | "table">("cards");
  useEffect(() => {
    const t = setTimeout(() => {
      try { if (localStorage.getItem("mahar.billerView") === "table") setBillerView("table"); } catch { /* private mode */ }
    }, 0);
    return () => clearTimeout(t);
  }, []);
  // The day's card stock statement: on hand, bought, sold, left, sales and margin per card.
  const [report, setReport] = useState<CardReportRow[] | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  function openReport() {
    setReportOpen(true);
    setReport(null);
    api<{ rows: CardReportRow[] }>(`/api/v1/billers/cards/report?date=${date}`).then((d) => setReport(d.rows)).catch((e) => push(e.message, "error"));
  }
  function chooseView(v: "cards" | "table") {
    setBillerView(v);
    try { localStorage.setItem("mahar.billerView", v); } catch { /* private mode */ }
  }
  const [countForm, setCountForm] = useState<Record<string, string>>({});
  const [cardsText, setCardsText] = useState<string | null>(null);
  useEffect(() => {
    api<{ amounts: number[]; onHand: Record<string, Record<string, number>> }>("/api/v1/billers/cards").then((d) => { setCardAmounts(d.amounts); setOnHand(d.onHand ?? {}); }).catch(() => {});
  }, []);
  async function saveCount() {
    if (!counting) return;
    setBusy(true);
    try {
      const counts = Object.fromEntries(Object.entries(countForm).map(([k, v]) => [k, Number(v) || 0]));
      await api(`/api/v1/billers/${counting.id}/cards`, { method: "PUT", body: { counts } });
      push("Cards counted");
      setCounting(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveCards() {
    const amounts = (cardsText ?? "").split(/[,\s]+/).map((v) => parseInt(v.replace(/[^\d]/g, ""), 10)).filter((n) => n > 0);
    try {
      const d = await api<{ amounts: number[] }>("/api/v1/billers/cards", { method: "PUT", body: { amounts } });
      setCardAmounts(d.amounts);
      setCardsText(null);
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    }
  }
  const otherDayOk = canRecordOtherDay(me?.user.roleName);

  const load = useCallback(() => {
    api<{ billers: Biller[]; totalFloat: string }>("/api/v1/billers?all=1")
      // A to Z by name, ignoring capitals, so "mpt" and "MPT" sit together.
      .then((d) => { setBillers([...d.billers].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }))); setTotalFloat(d.totalFloat); })
      .catch((e) => push(e.message, "error"));
    const params = new URLSearchParams({ date, pageSize: "200", ...(filter ? { billerId: filter } : {}) });
    api<{ txns: Txn[]; summary: Summary }>(`/api/v1/billers/txns?${params}`)
      .then((d) => { setTxns(d.txns); setSummary(d.summary); })
      .catch(() => {});
    api<Wallet[]>("/api/v1/wallets").then(setWallets).catch(() => {});
    api<{ onHand: Record<string, Record<string, number>> }>("/api/v1/billers/cards").then((d) => setOnHand(d.onHand ?? {})).catch(() => {});
  }, [push, filter, date]);

  useEffect(load, [load]);

  async function create() {
    setBusy(true);
    try {
      await api("/api/v1/billers", {
        method: "POST",
        body: {
          name: form.name,
          type: form.type,
          openingBalance: form.openingBalance || "0",
          notes: form.notes || undefined,
          sellPercent: num(form.sellPercent),
          refillPercent: num(form.refillPercent),
          refillMode: form.refillMode,
          logoUrl: form.logoUrl ?? undefined,
          color: form.color ?? undefined,
        },
      });
      push("Biller added");
      setShowNew(false);
      setForm({ name: "", type: "TOPUP_CARD", openingBalance: "", notes: "", sellPercent: "", refillPercent: "", refillMode: "DISCOUNT", logoUrl: null, color: null });
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  // The float the operator holds now, in kyat. Typing the amount works out what is left, and
  // typing what is left (read off the operator's app) works out the amount.
  const current = trading ? Number(trading.biller.currentBalance) / 100 : 0;
  const face = num(trade.faceAmount);
  // The biller's deal. Selling: the operator puts sellPercent of the amount back into the
  // balance (sell 15,000, 1,000 comes back). Refilling: BONUS adds refillPercent to the
  // balance (pay 100,000, get 106,000); DISCOUNT takes it off the cash (get 100,000, pay 94,000).
  const sellRate = trading?.kind === "SALE" ? trading.biller.sellPercent / 100 : 0;
  const refillRate = trading?.kind === "TOPUP" ? trading.biller.refillPercent / 100 : 0;
  const bonus = trading?.biller.refillMode === "BONUS";
  const commission = Math.max(Math.round(face * sellRate), 0);
  /** How much the balance moves for a given amount. */
  const moveFor = (amount: number) =>
    trading?.kind === "SALE" ? -amount + Math.round(amount * sellRate) : amount;
  // A bill sells for a round sum: an odd fall in the balance is paid as the next thousand up.
  const autoCash = Math.max(
    trading?.kind === "TOPUP"
      ? Math.round(bonus ? face / (1 + refillRate) : face * (1 - refillRate))
      : roundUpBill(face),
    0,
  );
  const cash = trade.cashTouched ? num(trade.cashAmount) : autoCash;
  // What the shop makes on this trade, shown before it is saved so a wrong figure is
  // caught at the counter rather than in a month-end report.
  const margin = trading?.kind === "TOPUP" ? face - cash : trading?.kind === "SALE" ? cash - face + commission : 0;
  const amountOk = trading?.kind === "ADJUST" ? face !== 0 : face > 0;
  const round2 = (n: number) => String(Math.round(n * 100) / 100);

  /** Taps a card (or takes one back, step -1): the amount follows the cards. */
  function tapCard(amount: number, step: 1 | -1) {
    const n = (trade.cards[amount] ?? 0) + step;
    if (n < 0) return;
    const next: Record<string, number> = { ...trade.cards, [amount]: n };
    if (n === 0) delete next[amount];
    const value = String(Math.max(0, num(trade.faceAmount) + step * amount));
    const v = num(value);
    setTrade({ ...trade, cards: next, faceAmount: value === "0" ? "" : value, leftAmount: value !== "0" ? round2(current + moveFor(v)) : "" });
  }

  function onAmount(value: string) {
    const v = num(value);
    setTrade({ ...trade, faceAmount: value, leftAmount: value.trim() ? round2(current + moveFor(v)) : "" });
  }

  function onLeft(value: string) {
    const v = num(value);
    if (!value.trim()) { setTrade({ ...trade, leftAmount: value, faceAmount: "" }); return; }
    // Selling with commission: the balance fell by amount × (1 − rate), so divide it back out.
    const amount = trading?.kind === "SALE" ? (current - v) / (1 - sellRate) : v - current;
    setTrade({ ...trade, leftAmount: value, faceAmount: String(Math.round(amount)) });
  }

  /** On a bonus refill the shop counts the cash it pays, so typing the cash works out the balance added. */
  function onCash(value: string) {
    if (trading?.kind === "TOPUP" && bonus && value.trim()) {
      const added = Math.round(num(value) * (1 + refillRate));
      setTrade({ ...trade, cashAmount: value, cashTouched: true, faceAmount: String(added), leftAmount: round2(current + added) });
      return;
    }
    setTrade({ ...trade, cashAmount: value, cashTouched: true });
  }

  function startTrade(biller: Biller, kind: string) {
    setTrading({ biller, kind });
    setTrade({
      faceAmount: "",
      leftAmount: "",
      cashAmount: "",
      cashTouched: false,
      walletId: wallets.find((w) => w.currency === cur)?.id ?? "",
      customerPhone: "",
      note: "",
      date: "",
      cards: {},
      channel: biller.type === "ELOAD" ? "ELOAD" : "TOPUP",
    });
  }

  /** Save, asking first when the trade is for a day other than today. */
  function saveTrade() {
    if (trade.date && trade.date !== todayDate()) setAskDate(trade.date);
    else void applyTrade();
  }

  const tradeAttempt = useAttemptRef();
  async function applyTrade() {
    if (!trading) return;
    setAskDate(null);
    setBusy(true);
    try {
      const saved = await api<{ id: string; txnNo: string; cashAmount: string }>("/api/v1/billers/txns", {
        method: "POST",
        body: {
          billerId: trading.biller.id,
          kind: trading.kind,
          faceAmount: String(face),
          cashAmount: trading.kind === "ADJUST" ? "0" : String(cash),
          commission: trading.kind === "SALE" ? String(commission) : "0",
          walletId: trading.kind === "ADJUST" ? undefined : (trade.walletId || undefined),
          note: trade.note || undefined,
          channel: trading.kind === "SALE" ? trade.channel : undefined,
          date: otherDayOk && trade.date && trade.date !== todayDate() ? trade.date : undefined,
          // The cards tapped, when they still make up the amount (the amount may have been typed over).
          cards: trading.biller.type === "TOPUP_CARD" && (trading.kind === "SALE" || trading.kind === "TOPUP") && Object.keys(trade.cards).length > 0
            && Object.entries(trade.cards).reduce((a, [k, n]) => a + Number(k) * n, 0) === face ? trade.cards : undefined,
          clientRef: tradeAttempt.clientRef(),
        },
      });
      tradeAttempt.reset();
      push(KIND_LABEL[trading.kind] ?? "Saved");
      // A float purchase paid in cash: add it to expense, asking first unless told not to.
      if (trading.kind === "TOPUP" && cash > 0 && trade.walletId) {
        const ask = { id: saved.id, txnNo: saved.txnNo, biller: trading.biller.name, cash: saved.cashAmount };
        if (floatAlways) addFloatExpense(ask, true);
        else { setRememberFloat(false); setFloatAsk(ask); }
      }
      setTrading(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function addFloatExpense(ask: { id: string; txnNo: string; cash: string }, auto = false) {
    try {
      await api(`/api/v1/billers/txns/${ask.id}/expense`, { method: "POST" });
      push(`${fmtMoney(ask.cash)} added to expense${auto ? " (auto)" : ""}`);
      if (rememberFloat) {
        try { localStorage.setItem(FLOAT_EXPENSE_KEY, "always"); } catch { /* private mode */ }
        setFloatAlways(true);
      }
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not add to expense", "error");
    } finally {
      setFloatAsk(null);
    }
  }

  function askAgain() {
    try { localStorage.removeItem(FLOAT_EXPENSE_KEY); } catch { /* private mode */ }
    setFloatAlways(false);
  }

  async function applyVoid() {
    if (!voiding) return;
    setBusy(true);
    try {
      await api(`/api/v1/billers/txns/${voiding.id}/void`, { method: "POST", body: { reason: voidReason } });
      push(`${voiding.txnNo} voided`);
      setVoiding(null); setVoidReason("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  /** A biller still holding a balance is first adjusted to zero, so the books show where
   *  that balance went, and then removed. */
  async function removeBiller() {
    if (!removing) return;
    setBusy(true);
    try {
      const balance = Number(removing.currentBalance) / 100;
      if (balance !== 0) {
        await api("/api/v1/billers/txns", {
          method: "POST",
          body: { billerId: removing.id, kind: "ADJUST", faceAmount: String(-balance), cashAmount: "0", note: "Set to zero before deleting" },
        });
      }
      await api(`/api/v1/billers/${removing.id}`, { method: "DELETE" });
      push(`${removing.name} deleted`);
      if (filter === removing.id) setFilter("");
      setRemoving(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveRates() {
    if (!rating) return;
    setBusy(true);
    try {
      await api(`/api/v1/billers/${rating.id}`, {
        method: "PATCH",
        body: { name: rates.name.trim(), type: rates.type, sellPercent: num(rates.sellPercent), refillPercent: num(rates.refillPercent), refillMode: rates.refillMode, logoUrl: rates.logoUrl ?? null, color: rates.color ?? null },
      });
      push("Saved");
      setRating(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  // Billers sold from on the day shown get a faint green, so one not sold yet (maybe out of
  // float, or forgotten) stands apart without shouting.
  const soldFrom = new Set(txns.filter((t) => t.kind === "SALE" && !t.voidedAt).map((t) => t.billerId));

  if (!billers) return <Spinner />;


  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <PageHeader
        title={<>Top-up Billers</>}
        lead={
          <>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" className="min-h-9 min-w-9 shrink-0 px-0" onClick={() => setDate(shiftDate(date, -1))} aria-label="Previous day"><ChevronLeft size={16} /></Button>
              <input
                type="date"
                value={date}
                max={today()}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                className="min-h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:focus:border-brand-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100"
              />
              <Button size="sm" variant="ghost" className="min-h-9 min-w-9 shrink-0 px-0" disabled={date >= today()} onClick={() => setDate(shiftDate(date, 1))} aria-label="Next day"><ChevronRight size={16} /></Button>
              {date !== today() && <Button size="sm" variant="secondary" className="min-h-9 shrink-0 whitespace-nowrap" onClick={() => setDate(today())}>Today</Button>}
            </div>
            <select value={filter} onChange={(e) => setFilter(e.target.value)} className="min-h-9 w-36 min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:focus:border-brand-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 sm:w-44">
              <option value="">All billers</option>
              {billers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </>
        }
      >
        {hasPerm("biller.manage") || hasPerm("biller.trade") ? (
          <Button variant={editMode ? "primary" : "secondary"} onClick={() => setEditMode(!editMode)}>
            <Pencil size={15} className="mr-1 inline" />{editMode ? "Done" : "Edit"}
          </Button>
        ) : null}
        {hasPerm("biller.manage") && (
          <Button onClick={() => setShowNew(true)}><Plus size={16} className="mr-1 inline" />New biller</Button>
        )}
      </PageHeader>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Card className="space-y-0.5 !p-2.5 border-brand-200 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10">
          <div className="text-xs font-medium text-brand-700 dark:text-brand-300">{date === today() ? "Today's sales total" : "Sales total"}</div>
          <div className="truncate text-base font-bold tabular-nums">{fmtMoney(summary?.soldFace ?? "0")}</div>
          <div className="text-xs text-gray-500 dark:text-zinc-400"><span className="tabular-nums">{summary?.soldCount ?? 0}</span> sales</div>
        </Card>
        <Card className="space-y-0.5 !p-2.5 border-brand-200 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10">
          <div className="text-xs font-medium text-brand-700 dark:text-brand-300">Stock value total</div>
          <div className={`truncate text-base font-bold tabular-nums ${Number(totalFloat) < 0 ? "text-red-600 dark:text-red-400" : ""}`}>{fmtMoney(totalFloat)}</div>
          <div className="text-xs text-gray-500 dark:text-zinc-400">Held with all billers now</div>
        </Card>
        <Card className="space-y-0.5 !p-2.5">
          <div className="text-xs text-gray-500 dark:text-zinc-400">Cash received</div>
          <div className="truncate text-base font-bold tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(summary?.soldCash ?? "0")}</div>
        </Card>
        <Card className="space-y-0.5 !p-2.5">
          <div className="text-xs text-gray-500 dark:text-zinc-400">Refilled</div>
          <div className="truncate text-base font-bold tabular-nums">{fmtMoney(summary?.refillFace ?? "0")}</div>
          <div className="text-xs text-gray-500 dark:text-zinc-400">Cash paid <span className="tabular-nums">{fmtMoney(summary?.refillCash ?? "0")}</span></div>
        </Card>
        <Card className="col-span-2 space-y-0.5 !p-2.5 lg:col-span-1">
          <div className="text-xs text-gray-500 dark:text-zinc-400">Margin</div>
          <div className={`text-base font-bold tabular-nums ${Number(summary?.profit ?? 0) < 0 ? "text-red-600 dark:text-red-400" : "text-brand-600 dark:text-brand-300"}`}>{fmtMoney(summary?.profit ?? "0")}</div>
        </Card>
      </div>

      {billers.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {billers.some((b) => b.type === "TOPUP_CARD") && (
            <button type="button" onClick={openReport} className="mr-auto inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-medium text-brand-600 transition hover:bg-brand-50 dark:border-night-700 dark:bg-night-800 dark:text-brand-300 dark:hover:bg-brand-500/10">
              Card report
            </button>
          )}
          <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-xs font-medium dark:bg-night-800">
            {([["cards", "Cards view"], ["table", "Table view"]] as const).map(([v, label]) => (
              <button key={v} type="button" onClick={() => chooseView(v)}
                className={cn("min-h-9 whitespace-nowrap rounded-md px-2.5 py-1 transition", billerView === v ? "bg-brand-600 text-white shadow-sm" : "text-gray-600 hover:text-gray-900 dark:text-zinc-300 dark:hover:text-zinc-50")}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {billers.length === 0 ? (
        <Card><Empty message="No billers yet. Add the operators this shop buys float from." /></Card>
      ) : billerView === "table" ? (
        <Table headers={["Biller", "Type", "Deal", "Balance", "Cards left", ""]} rightAlign={[3]} csv="billers" grid>
          {billers.map((b) => (
            <tr key={b.id} className={cn(!b.active && "opacity-60")}>
              <td className="px-2.5 py-1.5 font-medium"><span className="flex items-center gap-2"><BrandChip name={b.name} logo={b.logoUrl} color={b.color} size="sm" />{b.name}{!b.active && <span className="ml-1 text-xs text-gray-500 dark:text-zinc-400">off</span>}</span></td>
              <td className="px-2.5 py-1.5 text-sm"><BillerKindTag type={b.type} /></td>
              <td className="px-2.5 py-1.5 text-xs text-gray-500 dark:text-zinc-400">{dealLabel(b).join(" · ") || "—"}</td>
              <td className={cn("px-2.5 py-1.5 text-right font-semibold tabular-nums", Number(b.currentBalance) < 0 && "text-red-600 dark:text-red-400")}>{fmtMoney(b.currentBalance)}</td>
              <td className="px-2.5 py-1.5 text-xs tabular-nums">{b.type === "TOPUP_CARD" && onHand[b.id] && Object.keys(onHand[b.id]).length > 0 ? cardsLabel(onHand[b.id]) : "—"}</td>
              <td className="px-2.5 py-1.5">
                {hasPerm("biller.trade") && b.active && (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" onClick={() => startTrade(b, "SALE")}>Sell</Button>
                    <Button size="sm" variant="secondary" onClick={() => startTrade(b, "TOPUP")}>Buy float</Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {billers.map((b) => (
            <Card key={b.id} className={cn("flex h-full flex-col gap-1.5 !p-2.5", soldFrom.has(b.id) && "!border-brand-200/80 !bg-brand-50/50 dark:!border-brand-500/30 dark:!bg-brand-500/10")}>
              <div className="flex items-center gap-1.5">
                <BrandChip name={b.name} logo={b.logoUrl} color={b.color} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium leading-tight" title={b.name}>{b.name}</div>
                  <div className="mt-0.5 flex min-w-0 items-center gap-1">
                    <BillerKindTag type={b.type} className="shrink-0" />
                    <span className="truncate text-[11px] text-gray-500 dark:text-zinc-400">{dealLabel(b).join(" · ") || "—"}{!b.active && " · off"}</span>
                  </div>
                </div>
                {editMode && hasPerm("biller.manage") && (
                  <button
                    type="button"
                    aria-label={`Edit ${b.name}`}
                    title="Edit"
                    className="grid min-h-9 min-w-9 shrink-0 place-items-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-800 dark:hover:text-zinc-100 dark:hover:bg-night-800"
                    onClick={() => { setRating(b); setRates({ name: b.name, type: b.type, sellPercent: b.sellPercent ? String(b.sellPercent) : "", refillPercent: b.refillPercent ? String(b.refillPercent) : "", refillMode: b.refillMode === "BONUS" ? "BONUS" : "DISCOUNT", logoUrl: b.logoUrl ?? null, color: b.color ?? null }); }}
                  >
                    <Pencil size={13} />
                  </button>
                )}
              </div>
              <div className={`text-base font-bold tabular-nums ${Number(b.currentBalance) < 0 ? "text-red-600 dark:text-red-400" : ""}`}>
                {fmtMoney(b.currentBalance)}
              </div>
              {!(b.type === "TOPUP_CARD" && (onHand[b.id] || hasPerm("biller.manage"))) && <div aria-hidden className="min-h-9" />}
              {b.type === "TOPUP_CARD" && (onHand[b.id] || hasPerm("biller.manage")) && cardsOpen !== b.id && (
                <button type="button" onClick={() => setCardsOpen(b.id)} className="inline-flex min-h-9 items-center text-[11px] font-medium text-gray-500 dark:text-zinc-400 hover:text-brand-600 dark:hover:text-brand-300">
                  {`Cards${onHand[b.id] ? ` · ${Object.values(onHand[b.id]).reduce((a, n) => a + n, 0)}` : ""} ▾`}
                </button>
              )}
              {b.type === "TOPUP_CARD" && (onHand[b.id] || hasPerm("biller.manage")) && cardsOpen === b.id && (
                <div className="flex items-start gap-1 text-[11px] leading-snug" onClick={() => setCardsOpen(null)}>
                  <div className={cn("min-w-0 flex-1", onHand[b.id] && Object.values(onHand[b.id]).some((n) => n < 0) && "text-red-600 dark:text-red-400")}>
                    {onHand[b.id] && Object.keys(onHand[b.id]).length > 0
                      ? <><span className="text-gray-500 dark:text-zinc-400">Cards left: </span><span className="font-semibold tabular-nums">{cardsLabel(onHand[b.id])}</span>
                        <div className="text-gray-500 dark:text-zinc-400 tabular-nums">{`= ${Object.entries(onHand[b.id]).reduce((a, [k, n]) => a + Number(k) * n, 0).toLocaleString("en-US")}`}</div></>
                      : <span className="text-gray-400">No cards counted</span>}
                  </div>
                  {hasPerm("biller.manage") && (
                    <button type="button" className="inline-flex min-h-9 shrink-0 items-center px-1 font-medium text-brand-600 dark:text-brand-300 hover:underline"
                      onClick={(e) => { e.stopPropagation(); setCounting(b); setCountForm(Object.fromEntries(cardAmounts.map((a) => [String(a), String(Math.max(0, onHand[b.id]?.[a] ?? 0) || "")]))); }}>Count</button>
                  )}
                </div>
              )}
              {hasPerm("biller.trade") && b.active && (
                <div className="mt-auto grid grid-cols-2 gap-1 pt-0.5 text-[13px] font-medium">
                  <button type="button" onClick={() => startTrade(b, "SALE")} className="h-9 min-w-0 truncate whitespace-nowrap rounded-lg bg-brand-600 px-1 font-medium text-white transition hover:bg-brand-700 active:scale-[0.98]">Sell</button>
                  <button type="button" onClick={() => startTrade(b, "TOPUP")} className="h-9 min-w-0 truncate whitespace-nowrap rounded-lg border border-gray-300 bg-white px-1 font-medium text-gray-700 transition hover:bg-gray-50 active:scale-[0.98] dark:border-night-700 dark:bg-night-800 dark:text-zinc-200 dark:hover:bg-night-750">Buy float</button>
                  {editMode && <button type="button" onClick={() => startTrade(b, "ADJUST")} className="col-span-2 h-8 min-w-0 truncate whitespace-nowrap rounded-lg border border-gray-300 bg-white px-1 font-medium text-gray-700 transition hover:bg-gray-50 active:scale-[0.98] dark:border-night-700 dark:bg-night-800 dark:text-zinc-200 dark:hover:bg-night-750">Adjust</button>}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}



      {/* History split by kind: sales and float bought each on their own, adjustments under All. */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {([["SALE", "Sold"], ["TOPUP", "Bought"], ["ALL", "All"]] as const).map(([k, label]) => {
          const rows = k === "ALL" ? txns : txns.filter((t) => t.kind === k);
          const live = rows.filter((t) => !t.voidedAt);
          const face = live.reduce((a, t) => a + BigInt(t.faceAmount), 0n);
          return (
            <button
              key={k}
              type="button"
              onClick={() => setHistoryKind(k)}
              className={cn("flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition active:scale-[0.98]", historyKind === k ? "border-brand-600 bg-brand-600 text-white" : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:border-night-700")}
            >
              <span>{label}</span>
              <span className={cn("rounded-full px-1.5 text-xs tabular-nums", historyKind === k ? "bg-white/25" : "bg-gray-100 dark:bg-night-800")}>{rows.length}</span>
              {k !== "ALL" && live.length > 0 && <span className="text-xs tabular-nums opacity-80">{fmtMoney(face.toString())}</span>}
            </button>
          );
        })}
      </div>
      {historyKind === "SALE" && summary?.cards && summary.cards.length > 0 && !soldCardsOpen && (
        <button type="button" onClick={() => setSoldCardsOpen(true)} className="inline-flex min-h-9 items-center text-sm font-medium text-brand-600 dark:text-brand-300 hover:underline">
          {`Cards sold on this day · ${summary.cards.reduce((a, b) => a + b.cards.reduce((x, c) => x + c.count, 0), 0)} ▾`}
        </button>
      )}
      {historyKind === "SALE" && summary?.cards && summary.cards.length > 0 && soldCardsOpen && (
        <Card className="!p-3">
          <button type="button" onClick={() => setSoldCardsOpen(false)} className="mb-1 inline-flex min-h-9 items-center text-sm font-semibold">Cards sold on this day ▴</button>
          <div className="space-y-1 text-sm">
            {summary.cards.map((b) => (
              <div key={b.billerId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span className="min-w-20 font-medium">{b.billerName}</span>
                {b.cards.map((c) => (
                  <span key={c.amount} className="tabular-nums">{`${c.amount.toLocaleString("en-US")} × ${c.count}`}</span>
                ))}
                {BigInt(b.typed) > 0n && <span className="text-xs text-gray-500 dark:text-zinc-400">{`Typed in: ${fmtMoney(b.typed)}`}</span>}
                <span className="ml-auto text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtMoney(b.total)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
      {(() => {
        const rows = historyKind === "ALL" ? txns : txns.filter((t) => t.kind === historyKind);
        const all = historyKind === "ALL";
        if (rows.length === 0) {
          return <Card><Empty message={historyKind === "SALE" ? "No sales on this day." : historyKind === "TOPUP" ? "No float bought on this day." : "Nothing recorded on this day."} /></Card>;
        }
        return (
        <Table
          headers={[
            "No", "Biller", ...(all ? ["What"] : []),
            historyKind === "TOPUP" ? "Balance added" : "Face",
            historyKind === "TOPUP" ? "Cash paid" : historyKind === "SALE" ? "Cash received" : "Cash",
            historyKind === "TOPUP" ? "Bonus" : "Margin",
            "Float after", "",
          ]}
          rightAlign={all ? [3, 4, 5, 6] : [2, 3, 4, 5]}
        >
          {rows.map((t) => (
            <tr key={t.id} className={t.voidedAt ? "text-gray-400 line-through decoration-gray-400" : ""}>
              <td className="px-2.5 py-1.5">
                <div className="font-mono text-xs">{t.txnNo}</div>
                <div className="text-xs text-gray-500 dark:text-zinc-400">{fmtDateTime(t.createdAt)}</div>
              </td>
              <td className="px-2.5 py-1.5">
                <div>{t.biller.name}</div>
                {t.kind === "SALE" && channelOfSale(t.channel, t.biller.type) && <div className="text-xs text-gray-500 dark:text-zinc-400">{channelOfSale(t.channel, t.biller.type) === "ELOAD" ? "Eload" : "TOPUP"}</div>}
                {t.customerPhone && <div className="text-xs text-gray-500 dark:text-zinc-400">{t.customerPhone}</div>}
                {!all && t.voidedAt && <div className="text-xs font-semibold text-red-600 dark:text-red-400 no-underline" title={t.voidReason ?? ""}>Voided</div>}
              </td>
              {all ? (
                <td className="px-2.5 py-1.5 text-sm">
                  {KIND_LABEL[t.kind] ?? t.kind}
                  {t.voidedAt && <div className="inline-block text-xs font-semibold text-red-600 dark:text-red-400" title={t.voidReason ?? ""}>&nbsp;Voided</div>}
                </td>
              ) : null}
              <td className="px-2.5 py-1.5 text-right tabular-nums">
                {fmtMoney(t.faceAmount)}
                {readCards(t.cards) && <div className="text-xs text-gray-500 dark:text-zinc-400">{cardsLabel(readCards(t.cards)!)}</div>}
              </td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(t.cashAmount)}</td>
              <td className={`px-2.5 py-1.5 text-right tabular-nums ${Number(t.profit) < 0 ? "text-red-600 dark:text-red-400" : Number(t.profit) > 0 ? "text-brand-600 dark:text-brand-300" : "text-gray-400"}`}>
                {fmtMoney(t.profit)}
              </td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(t.balanceAfter)}</td>
              <td className="px-2.5 py-1.5 text-right">
                {!t.voidedAt && !t.biller.deletedAt && hasPerm("biller.trade") && (
                  <Button size="sm" variant="ghost" onClick={() => { setVoiding(t); setVoidReason(""); }}>Void</Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
        );
      })()}


      {/* Balance audit trail + opening-to-closing report for a date range. */}
      <div className="space-y-2 pt-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="mr-auto text-sm font-semibold">လက်ကျန် Audit နှင့် အစီရင်ခံစာ</h2>
          <a className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-medium text-brand-600 transition hover:bg-brand-50 dark:border-night-700 dark:bg-night-800 dark:text-brand-300 dark:hover:bg-brand-500/10"
            href={`/api/v1/billers/audit/export?format=csv&from=${auditFrom}&to=${auditTo}${filter ? `&billerId=${filter}` : ""}`}>CSV ဒေါင်းလုဒ်</a>
          <a className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-medium text-brand-600 transition hover:bg-brand-50 dark:border-night-700 dark:bg-night-800 dark:text-brand-300 dark:hover:bg-brand-500/10"
            href={`/api/v1/billers/audit/export?format=xlsx&from=${auditFrom}&to=${auditTo}${filter ? `&billerId=${filter}` : ""}`}>Excel ဒေါင်းလုဒ်</a>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <input type="date" aria-label="မှ" value={auditFrom} max={auditTo} onChange={(e) => e.target.value && setAuditFrom(e.target.value)}
            className="min-h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:focus:border-brand-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100" />
          <span className="text-gray-400">–</span>
          <input type="date" aria-label="ထိ" value={auditTo} max={today()} onChange={(e) => e.target.value && setAuditTo(e.target.value)}
            className="min-h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:focus:border-brand-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100" />
          <select aria-label="အမျိုးအစား" value={auditKind} onChange={(e) => setAuditKind(e.target.value)}
            className="min-h-9 min-w-0 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:focus:border-brand-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100">
            <option value="">အမျိုးအစား အားလုံး</option>
            <option value="TOPUP">လက်ကျန် ဖြည့်ခြင်း</option>
            <option value="SALE">ရောင်းချခြင်း</option>
            <option value="ADJUST">ပြင်ဆင်ခြင်း</option>
          </select>
          <input type="search" aria-label="ရှာရန်" placeholder="နံပါတ်၊ မှတ်ချက်၊ ဖုန်း ရှာရန်" value={auditQ} onChange={(e) => setAuditQ(e.target.value)}
            className="min-h-9 min-w-40 flex-1 rounded-lg border border-gray-300 bg-white px-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:focus:border-brand-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 sm:max-w-64" />
        </div>
        {reportRows.length > 0 && (
          <Table grid dense csv={false} rightAlign={[1, 2, 3, 4, 5, 6, 7]}
            headers={["Biller", "အစလက်ကျန်", "ဖြည့်ခြင်း", "ရောင်းချခြင်း", "ကော်မရှင်", "ပြင်ဆင်ခြင်း", "အမြတ်", "အဆုံးလက်ကျန်"]}>
            {reportRows.map((r) => (
              <tr key={r.billerId}>
                <td className="px-2 py-1.5 font-medium">{r.name}<span className="ml-1 text-xs text-gray-400">{r.count} ကြိမ်</span></td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(r.opening)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(r.topups)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-amber-600 dark:text-amber-400">{fmtMoney(r.sales)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(r.commission)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(r.adjustments)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(r.profit)}</td>
                <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{fmtMoney(r.closing)}</td>
              </tr>
            ))}
            {reportTotals && (
              <tr className="font-semibold">
                <td className="px-2 py-1.5">စုစုပေါင်း</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.opening)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.topups)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.sales)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.commission)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.adjustments)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.profit)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{fmtMoney(reportTotals.closing)}</td>
              </tr>
            )}
          </Table>
        )}
        {auditRows.length === 0 ? (
          <Card><Empty message="ရွေးထားသော ရက်အတွင်း လက်ကျန် ပြောင်းလဲမှု မရှိပါ။" /></Card>
        ) : (
          <div className="space-y-1.5">
            {auditRows.map((r) => (
              <Card key={r.id} className={cn("!p-2.5 text-sm", r.voidedAt && "opacity-60")}>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{r.billerName}</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">{AUDIT_KIND_MM[r.kind] ?? r.kind}</span>
                  <span className={cn("ml-auto font-semibold tabular-nums", BigInt(r.delta) < 0n ? "text-amber-600 dark:text-amber-400" : "text-brand-600 dark:text-brand-300")}>
                    {BigInt(r.delta) > 0n ? "+" : ""}{fmtMoney(r.delta)}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-gray-500 dark:text-zinc-400">
                  <span className="tabular-nums">{fmtMoney(r.balanceBefore)} → {fmtMoney(r.balanceAfter)}</span>
                  <span>{fmtDateTime(r.createdAt)}</span>
                  <span className="font-mono">{r.txnNo}</span>
                  {r.actor && <span>{r.actor}</span>}
                  {r.walletName && <span>{r.walletName}</span>}
                  {r.customerPhone && <span>{r.customerPhone}</span>}
                  {r.note && <span>{r.note}</span>}
                  {r.voidedAt && <span className="font-semibold text-red-600 dark:text-red-400">ပယ်ဖျက်ပြီး{r.voidReason ? ` · ${r.voidReason}` : ""}</span>}
                </div>
              </Card>
            ))}
          </div>
        )}
        {auditTotal > auditPageSize && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-zinc-300">
            <span>{(auditPage - 1) * auditPageSize + 1}–{Math.min(auditPage * auditPageSize, auditTotal)} / {auditTotal} ခု</span>
            <span className="flex items-center gap-1.5">
              <Button size="sm" variant="secondary" className="min-h-9 sm:min-h-8" disabled={auditPage <= 1} onClick={() => setAuditPage(auditPage - 1)}>အရင်စာမျက်နှာ</Button>
              <span className="tabular-nums">စာမျက်နှာ {auditPage} / {Math.ceil(auditTotal / auditPageSize)}</span>
              <Button size="sm" variant="secondary" className="min-h-9 sm:min-h-8" disabled={auditPage * auditPageSize >= auditTotal} onClick={() => setAuditPage(auditPage + 1)}>နောက်စာမျက်နှာ</Button>
            </span>
          </div>
        )}
      </div>

      <Modal open={reportOpen} onClose={() => setReportOpen(false)} wide title={`Card report · ${date}`}
        footer={<>
          <Button variant="secondary" onClick={() => setReportOpen(false)}>Close</Button>
          <Button disabled={!report?.length} onClick={() => reportRef.current && void printElement(reportRef.current)}>Print</Button>
        </>}>
        {!report ? <Spinner /> : report.length === 0 ? (
          <Empty message="No card movements yet. Count each card biller's cards first, then sell and buy by tapping cards." />
        ) : (() => {
          const sum = (k: "sold" | "bought") => report.reduce((a, r) => a + r[k], 0);
          const money = (k: "sales" | "profit") => report.reduce((a, r) => a + BigInt(r[k]), 0n).toString();
          return (
            <div ref={reportRef} className="space-y-2">
              <Table grid csv={`card-report-${date}`} rightAlign={[2, 3, 4, 5, 6, 7, 8, 9]}
                headers={["Biller", "Card", "Opening", "Bought", "Total", "Sold", "Left", "Cost", "Sales", "Margin"]}>
                {report.map((r) => (
                  <tr key={`${r.billerId}-${r.amount}`}>
                    <td className="px-2.5 py-1.5 font-medium">{r.billerName}</td>
                    <td className="px-2.5 py-1.5 tabular-nums">{r.amount.toLocaleString("en-US")}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{r.opening}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{r.bought || ""}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{r.opening + r.bought}</td>
                    <td className="px-2.5 py-1.5 text-right font-medium tabular-nums text-amber-600 dark:text-amber-400">{r.sold || ""}</td>
                    <td className={cn("px-2.5 py-1.5 text-right font-bold tabular-nums", r.closing < 0 ? "text-red-600 dark:text-red-400" : "text-brand-600 dark:text-brand-300")}>{r.closing}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-gray-500 dark:text-zinc-400">{r.cost ? fmtMoney(r.cost) : ""}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{BigInt(r.sales) ? fmtMoney(r.sales) : ""}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-brand-600 dark:text-brand-300">{BigInt(r.profit) ? fmtMoney(r.profit) : ""}</td>
                  </tr>
                ))}
                <tr className="font-bold">
                  <td className="px-2.5 py-1.5">Total</td>
                  <td className="px-2.5 py-1.5"></td>
                  <td className="px-2.5 py-1.5"></td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{sum("bought") || ""}</td>
                  <td className="px-2.5 py-1.5"></td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-amber-600 dark:text-amber-400">{sum("sold")}</td>
                  <td className="px-2.5 py-1.5"></td>
                  <td className="px-2.5 py-1.5"></td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoney(money("sales"))}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-brand-600 dark:text-brand-300">{fmtMoney(money("profit"))}</td>
                </tr>
              </Table>
              <p className="text-xs text-gray-500 dark:text-zinc-400">{"Opening is the last count plus cards bought and less cards sold before this day. Only sales and float bought by tapping cards are counted. Cost is by the biller's refill deal."}</p>
            </div>
          );
        })()}
      </Modal>

      <Modal open={Boolean(counting)} onClose={() => setCounting(null)} title={counting ? `Count cards · ${counting.name}` : "Count cards"}
        footer={<>
          <Button variant="secondary" onClick={() => setCounting(null)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void saveCount()}>Save</Button>
        </>}>
        <div className="space-y-3">
          <p className="text-xs text-gray-500 dark:text-zinc-400">Type how many of each card you have now. From here on, cards bought are added and cards sold are taken off. Money and the balance are not changed.</p>
          <div className="grid grid-cols-2 gap-2">
            {cardAmounts.map((a) => (
              <Input key={a} label={`${a.toLocaleString("en-US")} cards`} inputMode="numeric" value={countForm[String(a)] ?? ""}
                onChange={(e) => setCountForm({ ...countForm, [String(a)]: e.target.value.replace(/[^0-9]/g, "") })} />
            ))}
          </div>
          <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2 text-sm font-semibold dark:bg-night-800">
            <span>Total</span>
            <span className="tabular-nums">{`${Object.entries(countForm).reduce((t, [k, v]) => t + Number(k) * (Number(v) || 0), 0).toLocaleString("en-US")} MMK`}</span>
          </div>
        </div>
      </Modal>

      <Modal open={showNew} onClose={() => setShowNew(false)} title="New biller"
        footer={<>
          <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
          <Button onClick={create} disabled={busy || !form.name.trim()}>{busy ? "Saving…" : "Add"}</Button>
        </>}>
        <div className="space-y-3">
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Mytel" />
          <Select label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="TOPUP_CARD">Top-up card</option>
            <option value="ELOAD">E-load</option>
          </Select>
          <LogoPicker name={form.name} value={form.logoUrl} onChange={(logoUrl) => setForm({ ...form, logoUrl })} />
          {!form.logoUrl && <ColorPicker value={form.color} onChange={(color) => setForm({ ...form, color })} />}
          <Input
            label="Float held now"
            value={form.openingBalance}
            onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
            placeholder="0"
          />
          <button type="button" onClick={() => setNewMore(!newMore)} className="inline-flex min-h-9 items-center text-sm font-medium text-brand-600 dark:text-brand-300 hover:underline">
            {newMore ? "Commission & notes ▴" : "Commission & notes ▾"}
          </button>
          {newMore && (
            <div className="space-y-3 rounded-xl border border-gray-200 p-3 dark:border-night-750">
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                Float held now is what the operator is holding for this shop today. A minus figure is fine if the
                shop has sold ahead of paying.
              </p>
              <DealFields value={form} onChange={(v) => setForm({ ...form, ...v })} />
              <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(trading)}
        onClose={() => setTrading(null)}
        title={trading ? `${trading.biller.name} — ${KIND_LABEL[trading.kind]}` : ""}
        footer={trading && (<>
          <Button variant="secondary" onClick={() => setTrading(null)}>Cancel</Button>
          <Button onClick={saveTrade} disabled={busy || !amountOk || (trading.kind !== "ADJUST" && cash > 0 && !trade.walletId)}>{busy ? "Saving…" : "Save"}</Button>
        </>)}
      >
        {trading && (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2 text-sm dark:bg-night-800/60">
              <span className="text-gray-500 dark:text-zinc-400">Balance now</span>
              <b className="tabular-nums">{fmtMoney(trading.biller.currentBalance)}</b>
            </div>
            {trading.kind === "SALE" && (
              <div className="flex min-h-10 items-center justify-between rounded-lg border border-brand-600 bg-brand-50 px-3 text-sm dark:bg-brand-500/10">
                <span className="text-gray-500 dark:text-zinc-400">အမျိုးအစား</span>
                <b className="font-semibold text-brand-700 dark:text-brand-300">{trading.biller.type === "ELOAD" ? "Eload" : "TOPUP"}</b>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Input
                label={trading.kind === "SALE" ? "Sold amount" : trading.kind === "TOPUP" ? "Balance added" : "Correct by"}
                value={trade.faceAmount}
                inputMode="decimal"
                autoFocus
                onChange={(e) => onAmount(e.target.value)}
                placeholder={trading.kind === "ADJUST" ? "-5000" : "10000"}
              />
              <Input
                label={trading.kind === "ADJUST" ? "Actual balance" : "Balance left"}
                value={trade.leftAmount}
                inputMode="decimal"
                onChange={(e) => onLeft(e.target.value)}
                placeholder={String(current)}
              />
            </div>
            {trading.biller.type === "TOPUP_CARD" && (trading.kind === "SALE" || trading.kind === "TOPUP") && (
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {cardAmounts.map((a) => (
                    <button key={a} type="button" onClick={() => tapCard(a, 1)}
                      className="min-h-9 whitespace-nowrap rounded-lg border border-brand-300 bg-brand-50 px-2.5 text-sm font-semibold tabular-nums text-brand-700 transition hover:bg-brand-100 active:scale-[0.98] dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-500/20">
                      {`+${a.toLocaleString("en-US")}`}
                      {onHand[trading.biller.id]?.[a] !== undefined && (
                        <span className={cn("ml-1 text-[11px] font-normal", (onHand[trading.biller.id][a] ?? 0) - (trading.kind === "SALE" ? trade.cards[a] ?? 0 : 0) < 0 ? "text-red-600 dark:text-red-400" : "opacity-70")}>
                          {`(${(onHand[trading.biller.id][a] ?? 0) + (trading.kind === "TOPUP" ? 1 : -1) * (trade.cards[a] ?? 0)})`}
                        </span>
                      )}
                    </button>
                  ))}
                  {trade.faceAmount.trim() !== "" && (
                    <button type="button" onClick={() => { onAmount(""); setTrade((t) => ({ ...t, cards: {} })); }} className="min-h-9 px-2 text-xs text-gray-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400">Clear</button>
                  )}
                  {hasPerm("biller.manage") && cardsText === null && (
                    <button type="button" onClick={() => setCardsText(cardAmounts.join(", "))} className="ml-auto inline-flex min-h-9 items-center px-1 text-xs font-medium text-brand-600 dark:text-brand-300 hover:underline">Edit cards</button>
                  )}
                </div>
                {cardsText !== null && (
                  <div className="mt-2 flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <Input label="Card amounts (comma between)" value={cardsText} onChange={(e) => setCardsText(e.target.value)} placeholder="1000, 3000, 5000, 10000" />
                    </div>
                    <Button variant="secondary" onClick={() => setCardsText(null)}>Cancel</Button>
                    <Button onClick={() => void saveCards()}>Save</Button>
                  </div>
                )}
                {Object.keys(trade.cards).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(trade.cards).sort((x, y) => Number(x[0]) - Number(y[0])).map(([amount, n]) => (
                      <button key={amount} type="button" onClick={() => tapCard(Number(amount), -1)} title="Take one back"
                        className="inline-flex min-h-9 items-center whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-amber-800 transition active:scale-[0.98] dark:bg-amber-500/10 dark:text-amber-300">
                        {`${Number(amount).toLocaleString("en-US")} × ${n}`} <span className="opacity-60">−</span>
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">Tap each card sold; two 5,000 cards make 10,000. Tap a count to take one back.</p>
              </div>
            )}
            <p className="text-xs text-gray-500 dark:text-zinc-400">
              {trading.kind === "ADJUST" ? "Type the balance the operator shows; the difference is worked out." : "Type either one; the other is worked out."}
            </p>
            {trade.faceAmount.trim() !== "" && !amountOk && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {trading.kind === "SALE" ? "Balance left must be lower than the balance now." : trading.kind === "TOPUP" ? "Balance left must be higher than the balance now." : "That is the same as the balance now."}
              </p>
            )}
            {trading.kind !== "ADJUST" && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label={trading.kind === "TOPUP" ? "Cash paid" : "Cash received"}
                    value={trade.cashTouched ? trade.cashAmount : (face > 0 ? String(autoCash) : "")}
                    inputMode="decimal"
                    onChange={(e) => onCash(e.target.value)}
                    placeholder="0"
                  />
                  <Select label={trading.kind === "TOPUP" ? "Paid out of" : "Paid into"} value={trade.walletId} onChange={(e) => setTrade({ ...trade, walletId: e.target.value })}>
                    <option value="">Choose…</option>
                    {wallets.filter((w) => w.currency === cur).map((w) => (
                      <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>
                    ))}
                  </Select>
                </div>
                {trading.kind === "SALE" && commission > 0 && (
                  <div className="flex justify-between text-sm">
                    <span>Commission back to balance</span>
                    <b className="tabular-nums text-brand-600 dark:text-brand-300">+{commission.toLocaleString()}</b>
                  </div>
                )}
                {trading.kind === "TOPUP" && refillRate > 0 && face > 0 && (
                  <div className="flex justify-between text-sm">
                    <span>{bonus ? "Bonus added to balance" : "Discount on cash"}</span>
                    <b className="tabular-nums text-brand-600 dark:text-brand-300">{(face - cash).toLocaleString()}</b>
                  </div>
                )}
                {margin !== 0 && (
                  <div className="flex justify-between text-sm">
                    <span>{trading.kind === "SALE" && margin > 0 ? "Profit (added to income as Bill Profit)" : "Margin on this trade"}</span>
                    <b className={`tabular-nums ${margin < 0 ? "text-red-600 dark:text-red-400" : "text-brand-600 dark:text-brand-300"}`}>
                      {fmtMoney(String(Math.round(margin * 100)))}
                    </b>
                  </div>
                )}
              </>
            )}
            <Input label="Note" value={trade.note} onChange={(e) => setTrade({ ...trade, note: e.target.value })} />
            {otherDayOk && (
              <Input label="Date" type="date" max={todayDate()} value={trade.date || todayDate()} onChange={(e) => setTrade({ ...trade, date: e.target.value })} />
            )}
            {trading.kind === "TOPUP" && floatAlways && (
              <p className="text-xs text-gray-500 dark:text-zinc-400">The cash paid is added to expense automatically. <button type="button" className="text-brand-600 dark:text-brand-300" onClick={askAgain}>Ask me instead</button></p>
            )}
          </div>
        )}
      </Modal>

      <OtherDayConfirm date={askDate} busy={busy} onCancel={() => setAskDate(null)} onConfirm={() => void applyTrade()} />

      <Modal open={Boolean(floatAsk)} onClose={() => setFloatAsk(null)} title="Add to expense?"
        footer={floatAsk && (<>
          <Button variant="secondary" onClick={() => setFloatAsk(null)}>No</Button>
          <Button onClick={() => addFloatExpense(floatAsk)}>Yes, add to expense</Button>
        </>)}>
        {floatAsk && (
          <div className="space-y-3">
            <p className="text-sm">
              {`Add ${fmtMoney(floatAsk.cash)} paid for ${floatAsk.biller} float (${floatAsk.txnNo}) to expense as Daily Bill Expense?`}
            </p>
            <p className="text-xs text-gray-500 dark:text-zinc-400">The money already left the wallet with this purchase; this only records it as an expense, so it is not taken out twice. Reports then count top-up cost from your float purchases.</p>
            <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="size-5 shrink-0 cursor-pointer accent-brand-600" checked={rememberFloat} onChange={(e) => setRememberFloat(e.target.checked)} />
              Always add, don&apos;t ask again
            </label>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title={`Void ${voiding?.txnNo ?? ""}`}
        footer={voiding && (<>
          <Button variant="secondary" onClick={() => setVoiding(null)}>Close</Button>
          <Button variant="danger" onClick={applyVoid} disabled={busy || voidReason.trim().length < 3}>{busy ? "Saving…" : "Void"}</Button>
        </>)}>
        {voiding && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600 dark:text-zinc-300">
              {voiding.biller.name} · {KIND_LABEL[voiding.kind] ?? voiding.kind} · {fmtMoney(voiding.faceAmount)}
            </p>
            <p className="text-xs text-gray-500 dark:text-zinc-400">The balance and the cash go back as they were. The record stays in the list, crossed out.</p>
            <Input label="Reason (required)" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Wrong amount" />
          </div>
        )}
      </Modal>

      <Modal open={Boolean(removing)} onClose={() => setRemoving(null)} title={`Delete ${removing?.name ?? ""}`}
        footer={removing && (<>
          <Button variant="secondary" onClick={() => setRemoving(null)}>Cancel</Button>
          <Button variant="danger" onClick={removeBiller} disabled={busy}>
            {busy ? "Saving…" : Number(removing.currentBalance) !== 0 ? "Set to 0 and delete" : "Delete"}
          </Button>
        </>)}>
        {removing && (
          <div className="space-y-3">
            {Number(removing.currentBalance) !== 0 ? (
              <p className="text-sm text-gray-600 dark:text-zinc-300">
                This biller still has a balance of <b className="tabular-nums">{fmtMoney(removing.currentBalance)}</b>. It will be set to 0 with an adjustment, then the biller is deleted.
              </p>
            ) : (
              <p className="text-sm text-gray-600 dark:text-zinc-300">The biller is removed from the list. Its past movements stay in the records.</p>
            )}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(rating)} onClose={() => setRating(null)} title="Edit biller"
        footer={rating && (<>
          <button type="button" onClick={() => { setRemoving(rating); setRating(null); }}
            className="mr-auto inline-flex min-h-10 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-red-600 transition hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">
            <Trash2 size={15} />Delete biller
          </button>
          <Button variant="secondary" onClick={() => setRating(null)}>Cancel</Button>
          <Button onClick={saveRates} disabled={busy || !rates.name.trim()}>{busy ? "Saving…" : "Save"}</Button>
        </>)}>
        <div className="space-y-3">
          <Input label="Name" value={rates.name} onChange={(e) => setRates({ ...rates, name: e.target.value })} />
          <Select label="အမျိုးအစား" value={rates.type} onChange={(e) => setRates({ ...rates, type: e.target.value })}>
            <option value="ELOAD">Eload</option>
            <option value="TOPUP_CARD">TOPUP</option>
          </Select>
          <LogoPicker name={rates.name} value={rates.logoUrl} onChange={(logoUrl) => setRates({ ...rates, logoUrl })} />
          {!rates.logoUrl && <ColorPicker value={rates.color} onChange={(color) => setRates({ ...rates, color })} />}
          <DealFields value={rates} onChange={(v) => setRates({ ...rates, ...v })} />
        </div>
      </Modal>
    </div>
  );
}

type Deal = { sellPercent: string; refillPercent: string; refillMode: RefillMode };

/** The biller's deal: commission back on sales, and how a refill is discounted. Leave a
 *  percent at 0 for a biller that gives nothing. */
/** A percent from two amounts, to four decimals and without trailing zeros. */
function pctFrom(part: number, whole: number): string {
  if (!(whole > 0) || !(part >= 0)) return "";
  return String(Math.round((part / whole) * 100 * 10000) / 10000);
}

function DealFields({ value, onChange }: { value: Deal; onChange: (v: Partial<Deal>) => void }) {
  const refill = num(value.refillPercent);
  // Shops know their deal as two amounts ("get 500,000, pay 484,000"), not as a percent.
  const [calc, setCalc] = useState<{ get: string; pay: string } | null>(null);
  const [sellCalc, setSellCalc] = useState<{ sold: string; back: string } | null>(null);

  function fromAmounts(next: { get: string; pay: string }, mode = value.refillMode) {
    setCalc(next);
    const get = num(next.get);
    const pay = num(next.pay);
    if (get > 0 && pay > 0 && get >= pay) {
      // Discount: the cut is a share of the balance. Bonus: the extra is a share of the cash.
      onChange({ refillPercent: pctFrom(get - pay, mode === "BONUS" ? pay : get) });
    }
  }
  return (
    <div className="space-y-3 rounded-xl border border-gray-200 p-3 dark:border-night-750">
      <div>
        <Input label="Sell commission %" value={value.sellPercent} inputMode="decimal" placeholder="0" onChange={(e) => onChange({ sellPercent: e.target.value })} />
        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">
          {num(value.sellPercent) > 0
            ? `Sell 15,000 → ${Math.round(15000 * num(value.sellPercent) / 100).toLocaleString()} comes back to the balance.`
            : "0 if nothing comes back when you sell."}
        </p>
        {sellCalc ? (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Input label="Sold" value={sellCalc.sold} inputMode="decimal" placeholder="15000" onChange={(e) => {
              const next = { ...sellCalc, sold: e.target.value };
              setSellCalc(next);
              if (num(next.sold) > 0 && num(next.back) > 0) onChange({ sellPercent: pctFrom(num(next.back), num(next.sold)) });
            }} />
            <Input label="Came back" value={sellCalc.back} inputMode="decimal" placeholder="1000" onChange={(e) => {
              const next = { ...sellCalc, back: e.target.value };
              setSellCalc(next);
              if (num(next.sold) > 0 && num(next.back) > 0) onChange({ sellPercent: pctFrom(num(next.back), num(next.sold)) });
            }} />
          </div>
        ) : (
          <button type="button" className="mt-0.5 inline-flex min-h-9 items-center text-xs font-medium text-brand-600 dark:text-brand-300 hover:underline" onClick={() => setSellCalc({ sold: "", back: "" })}>
            Work out % from amounts
          </button>
        )}
      </div>
      <div className="space-y-2">
        <span className="block text-xs font-medium text-gray-700 dark:text-zinc-300">Refill</span>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 text-xs dark:bg-night-800">
          {(["BONUS", "DISCOUNT"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { onChange({ refillMode: m }); if (calc) fromAmounts(calc, m); }}
              className={`min-h-9 whitespace-nowrap rounded-md px-2 py-1 font-medium transition ${value.refillMode === m ? "bg-white shadow-sm dark:bg-night-700 dark:text-zinc-50" : "text-gray-500 hover:text-gray-700 dark:text-zinc-400 dark:hover:text-zinc-200"}`}
            >
              {m === "BONUS" ? "Bonus to balance" : "Discount on cash"}
            </button>
          ))}
        </div>
        <Input label="Refill %" value={value.refillPercent} inputMode="decimal" placeholder="0" onChange={(e) => onChange({ refillPercent: e.target.value })} />
        <p className="text-xs text-gray-500 dark:text-zinc-400">
          {refill <= 0
            ? "0 if the refill has no bonus or discount."
            : value.refillMode === "BONUS"
              ? `Pay 100,000 → balance gets ${Math.round(100000 * (1 + refill / 100)).toLocaleString()}.`
              : `Get 100,000 balance → pay ${Math.round(100000 * (1 - refill / 100)).toLocaleString()}.`}
        </p>
        {calc ? (
          <div className="grid grid-cols-2 gap-2">
            <Input label="Balance you get" value={calc.get} inputMode="decimal" placeholder="500000" onChange={(e) => fromAmounts({ ...calc, get: e.target.value })} />
            <Input label="Cash you pay" value={calc.pay} inputMode="decimal" placeholder="484000" onChange={(e) => fromAmounts({ ...calc, pay: e.target.value })} />
          </div>
        ) : (
          <button type="button" className="inline-flex min-h-9 items-center text-xs font-medium text-brand-600 dark:text-brand-300 hover:underline" onClick={() => setCalc({ get: "", pay: "" })}>
            Work out % from amounts
          </button>
        )}
      </div>
    </div>
  );
}
