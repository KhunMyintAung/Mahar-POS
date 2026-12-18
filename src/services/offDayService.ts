import { PARTNER_REPAIR_PAYMENT } from "@/lib/partnerWorkspace";
import { prisma } from "@/lib/prisma";
import { businessDateOf, dateRangeUtc, todayBusinessDate } from "@/lib/dates";
import { countDays, NO_OFF_DAYS, OFF_DAYS_KEY, parseOffDays, type DayCounts, type OffDays } from "@/lib/offDays";
import { DEFAULT_REPAIR_FLOW, repairFlowFromStored, REPAIR_FLOW_KEY } from "@/lib/repairFlow";
import { reportActivityDays } from "@/lib/reportActivityDays";

export async function loadOffDays(businessId: string): Promise<OffDays> {
  const row = await prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: OFF_DAYS_KEY } }, select: { value: true } });
  if (!row) return NO_OFF_DAYS;
  try { return parseOffDays(JSON.parse(row.value)); } catch { return NO_OFF_DAYS; }
}

/** Valid operating records only. Wallet setup, reconciliation, internal transfers and
 *  reversal housekeeping do not establish a business day. Dated source records preserve
 *  backdated/offline dates; timestamps use the current shop's request timezone. */
export async function activeDates(businessId: string, from: string, to: string, branchIds?: string[]): Promise<Set<string>> {
  if (from > to) return new Set();
  const branch = branchIds ? { branchId: { in: branchIds } } : {};
  const range = { gte: dateRangeUtc(from).gte, lt: dateRangeUtc(to).lt };
  const dates = { gte: from, lte: to };
  const [flowRow, sales, entries, purchases, billers, moneyServices, ledger, receivablePayments, payablePayments] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: REPAIR_FLOW_KEY } }, select: { value: true } }),
    prisma.sale.groupBy({ by: ["date"], where: { businessId, deletedAt: null, status: "COMPLETED", date: dates, ...branch } }),
    prisma.incomeExpense.groupBy({ by: ["date"], where: { businessId, deletedAt: null, status: "COMPLETED", date: dates, ...branch } }),
    prisma.purchase.groupBy({ by: ["date"], where: { businessId, deletedAt: null, status: "COMPLETED", date: dates, ...branch } }),
    prisma.billerTxn.findMany({ where: { businessId, voidedAt: null, kind: { in: ["TOPUP", "SALE"] }, createdAt: range, ...branch }, select: { createdAt: true, kind: true } }),
    prisma.moneyService.findMany({ where: { businessId, voidedAt: null, kind: { in: ["TRANSFER", "CASHOUT"] }, createdAt: range, ...branch }, select: { createdAt: true, kind: true } }),
    // Repair refunds use the same references with CREDIT direction. Keep actual money,
    // including historical postings in record-only mode; never use job charge/paid fields.
    prisma.walletLedgerEntry.findMany({ where: { businessId, refType: { in: ["REPAIR_DEPOSIT", "REPAIR_PAYMENT", PARTNER_REPAIR_PAYMENT] }, amount: { gt: 0n }, createdAt: range, ...branch }, select: { createdAt: true, refType: true, amount: true } }),
    prisma.receivablePayment.findMany({ where: { date: dates, receivable: { businessId, deletedAt: null, status: { not: "CANCELLED" }, ...branch } }, select: { date: true } }),
    prisma.payablePayment.findMany({ where: { date: dates, payable: { businessId, deletedAt: null, status: { not: "CANCELLED" }, ...branch } }, select: { date: true } }),
  ]);
  const flow = flowRow ? repairFlowFromStored(flowRow.value) : DEFAULT_REPAIR_FLOW;
  const repairJobs = flow.money === "job" ? await prisma.repairJob.findMany({
    where: { businessId, deletedAt: null, status: { not: "CANCELLED" }, OR: [{ receivedAt: range }, { deliveredAt: range }], ...branch },
    select: { receivedAt: true, deliveredAt: true, status: true },
  }) : [];
  return reportActivityDays({ sales, entries, purchases, billers, moneyServices, ledger, repairJobs, debtPayments: [...receivablePayments, ...payablePayments] }, { from, to, repairMoney: flow.money });
}

export interface OffDayReport {
  /** The weekly off days and the dates marked off. */
  config: OffDays;
  /** The report's own period, up to today. */
  period: DayCounts;
  /** The whole year of the period's end, up to today. */
  year: DayCounts & { year: string };
}

/** Open/closed operating days for a period and its year; quiet days default to closed. */
export async function offDayReport(businessId: string, from: string, to: string, branchIds?: string[]): Promise<OffDayReport> {
  const today = todayBusinessDate();
  const year = to.slice(0, 4);
  const yearFrom = `${year}-01-01`;
  const yearTo = `${year}-12-31`;
  const first = from < yearFrom ? from : yearFrom;
  const last = to > yearTo ? to : yearTo;
  const [config, active, business] = await Promise.all([
    loadOffDays(businessId),
    activeDates(businessId, first, last < today ? last : today, branchIds),
    prisma.business.findUnique({ where: { id: businessId }, select: { createdAt: true } }),
  ]);
  // Days before the shop started are not its off days: count from its first day (the day it
  // joined, or an earlier record brought in from its books).
  const joined = business ? businessDateOf(business.createdAt) : first;
  const earliest = [...active].sort()[0];
  const start = earliest && earliest < joined ? earliest : joined;
  const from_ = (d: string) => (d < start ? start : d);
  return {
    config,
    period: countDays(from_(from), to, today, active, config),
    year: { year, ...countDays(from_(yearFrom), yearTo, today, active, config) },
  };
}
