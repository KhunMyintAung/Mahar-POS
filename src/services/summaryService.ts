import { Tx } from "@/lib/prisma";
import { dateRangeUtc } from "@/lib/dates";
import { bucketForKey } from "@/lib/incomeCategories";
import { businessCurrency } from "@/services/currencyService";
import type { Currency } from "@/lib/currency";
import { repairFlowFromStored, REPAIR_FLOW_KEY } from "@/lib/repairFlow";
import { PAWN_INTEREST_LABEL } from "@/lib/pawnTerms";

// Computes the daily business summary used by both the dashboard and daily close.

export interface DaySummary {
  /** thbWallets lets screens hide the THB figure for a shop that never set up a THB wallet. */
  wallets: { totalMmk: bigint; totalThb: bigint; thbWallets: number; lowBalance: { id: string; name: string; currentBalance: bigint; minBalance: bigint }[] };
  credit: { newIssued: bigint; collected: bigint; outstanding: bigint };
  payable: { newIssued: bigint; paid: bigint; outstanding: bigint };
  general: { otherIncome: bigint; expense: bigint; netCashMovement: bigint };
}

export async function computeDaySummary(
  tx: Tx,
  businessId: string,
  date: string,
  branchIds?: string[], // undefined = all branches
  // The caller may already know the shop's currency (the dashboard reads it once for
  // summary, income and expense together); left out, it is looked up here.
  knownCurrency?: Currency
): Promise<DaySummary> {
  const range = dateRangeUtc(date);
  const branchFilter = branchIds ? { branchId: { in: branchIds } } : {};

  // --- Wallets (and the currency, when the caller did not bring it)
  const [wallets, main] = await Promise.all([
    tx.wallet.findMany({
      where: { businessId, deletedAt: null, active: true, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      select: { id: true, name: true, currency: true, currentBalance: true, minBalance: true },
    }),
    knownCurrency ?? businessCurrency(businessId, tx),
  ]);
  // totalMmk is the shop's main currency (MMK, USD or THB); THB is counted on its own only
  // as a second currency held beside it.
  const primaryScope = { businessId, currency: main, ...branchFilter };
  let totalMmk = 0n, totalThb = 0n, thbWallets = 0;
  const lowBalance = [];
  for (const w of wallets) {
    if (w.currency === main) totalMmk += w.currentBalance;
    else if (w.currency === "THB") { totalThb += w.currentBalance; thbWallets++; }
    if (w.minBalance > 0n && w.currentBalance < w.minBalance) {
      lowBalance.push({ id: w.id, name: w.name, currentBalance: w.currentBalance, minBalance: w.minBalance });
    }
  }

  // --- Credit / Payable, income / expense and the day's net cash movement: none of
  // these waits on another, so they go together rather than in three rounds.
  const [newCredit, collected, outstandingCredit, newPayable, paidPayable, outstandingPayable, income, expense, ledger] =
    await Promise.all([
      tx.receivable.aggregate({
        where: { ...primaryScope, deletedAt: null, creditDate: date },
        _sum: { originalAmount: true },
      }),
      tx.receivablePayment.aggregate({
        where: { date, receivable: primaryScope },
        _sum: { amount: true },
      }),
      tx.receivable.aggregate({
        where: { ...primaryScope, deletedAt: null, status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] } },
        _sum: { remainingAmount: true },
      }),
      tx.payable.aggregate({
        where: { ...primaryScope, deletedAt: null, payableDate: date },
        _sum: { originalAmount: true },
      }),
      tx.payablePayment.aggregate({
        where: { date, payable: primaryScope },
        _sum: { amount: true },
      }),
      tx.payable.aggregate({
        where: { ...primaryScope, deletedAt: null, status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] } },
        _sum: { remainingAmount: true },
      }),
      tx.incomeExpense.aggregate({
        where: { ...primaryScope, deletedAt: null, type: "INCOME", status: "COMPLETED", date },
        _sum: { amount: true },
      }),
      tx.incomeExpense.aggregate({
        where: { ...primaryScope, deletedAt: null, type: "EXPENSE", status: "COMPLETED", date },
        _sum: { amount: true },
      }),
      // Net cash movement from the ledger for the date, summed in the database
      // rather than fetching every entry of the day to add up here.
      tx.walletLedgerEntry.groupBy({
        by: ["direction"],
        where: { businessId, createdAt: range, wallet: { currency: main }, ...branchFilter },
        _sum: { amount: true },
      }),
    ]);

  let netCash = 0n;
  for (const l of ledger) netCash += l.direction === "DEBIT" ? l._sum.amount ?? 0n : -(l._sum.amount ?? 0n);

  return {
    wallets: { totalMmk, totalThb, thbWallets, lowBalance },
    credit: {
      newIssued: newCredit._sum.originalAmount ?? 0n,
      collected: collected._sum.amount ?? 0n,
      outstanding: outstandingCredit._sum.remainingAmount ?? 0n,
    },
    payable: {
      newIssued: newPayable._sum.originalAmount ?? 0n,
      paid: paidPayable._sum.amount ?? 0n,
      outstanding: outstandingPayable._sum.remainingAmount ?? 0n,
    },
    general: {
      otherIncome: income._sum.amount ?? 0n,
      expense: expense._sum.amount ?? 0n,
      netCashMovement: netCash,
    },
  };
}

/** One line of a day's money: where it came from (or went), and how much. */
export interface DayLine { label: string; amount: bigint }

export interface DayIncome {
  sales: bigint; service: bigint; topup: bigint; other: bigint; total: bigint;
  /** Each source on its own: till sales, repairs, top-up sales and every income category entered. */
  lines: DayLine[];
  /** Income put in under Daily Service (Other income), on its own. */
  serviceIncome: bigint;
}

/** Everything the shop took in on a day, in one figure: till sales, repair money taken
 *  (deposits and payments, less refunds), the cash from top-up sales, and other income.
 *  Income entered under the Daily Sale / Daily Service categories counts with sales and
 *  service. Shared by the dashboard and the Telegram daily report so they always agree. */
export async function computeDayIncome(
  tx: Tx,
  businessId: string,
  date: string,
  branchIds?: string[],
  salesTotal?: bigint,
  knownCurrency?: Currency
): Promise<DayIncome> {
  const range = dateRangeUtc(date);
  const branch = branchIds ? { branchId: { in: branchIds } } : {};
  const [main, repairSetting] = await Promise.all([
    knownCurrency ?? businessCurrency(businessId, tx),
    tx.systemSetting.findUnique({ where: { businessId_key: { businessId, key: REPAIR_FLOW_KEY } }, select: { value: true } }),
  ]);
  const recordOnly = repairFlowFromStored(repairSetting?.value).money === "record";
  const [repairIn, repairOut, topup, sales, incomeByCategory, keyed, pawnInterest, pawnCredit] = await Promise.all([
    tx.walletLedgerEntry.aggregate({
      where: { businessId, direction: "DEBIT", createdAt: range, refType: { in: ["REPAIR_DEPOSIT", "REPAIR_PAYMENT"] }, wallet: { currency: main }, ...branch },
      _sum: { amount: true },
    }),
    tx.walletLedgerEntry.aggregate({
      where: { businessId, direction: "CREDIT", createdAt: range, refType: { in: ["REPAIR_DEPOSIT", "REPAIR_PAYMENT"] }, wallet: { currency: main }, ...branch },
      _sum: { amount: true },
    }),
    tx.billerTxn.aggregate({
      // Till cards are inside the POS sale total. Leave them out of this top-up sum.
      where: {
        businessId, voidedAt: null, createdAt: range, kind: "SALE", biller: { currency: main }, ...branch,
        OR: [{ note: null }, { note: { not: { startsWith: "pos-sale:" } } }],
      },
      _sum: { cashAmount: true },
    }),
    salesTotal !== undefined
      ? Promise.resolve(salesTotal)
      : tx.sale.aggregate({
          where: { businessId, deletedAt: null, status: "COMPLETED", date, ...branch },
          _sum: { total: true },
        }).then((a) => a._sum.total ?? 0n),
    // Bill Profit entries made by bill sales are left out: their money is already in the
    // cash taken for those sales, shown whole under Top-up & Bill sales. (The report shows
    // that profit as Other income.)
    tx.incomeExpense.groupBy({
      by: ["categoryName"],
      where: { businessId, deletedAt: null, type: "INCOME", status: "COMPLETED", billerTxnId: null, date, currency: main, ...branch },
      _sum: { amount: true },
    }),
    // Entries carry the category's name; the standard ones are told apart by their key, so
    // a renamed "Daily Sale Income" still counts with sales.
    tx.category.findMany({ where: { businessId, type: "INCOME", systemKey: { not: null } }, select: { name: true, systemKey: true } }),
    tx.walletLedgerEntry.groupBy({
      by: ["direction"], where: { businessId, createdAt: range, refType: "PAWN_INTEREST", wallet: { currency: main }, ...branch },
      _sum: { amount: true },
    }),
    tx.pawnInterestCreditApplication.aggregate({
      where: { date, pawn: { businessId, currency: main, ...branch } }, _sum: { amount: true },
    }),
  ]);
  const keyOf = new Map(keyed.map((c) => [c.name.toLowerCase(), c.systemKey]));
  const byBucket = { sales: 0n, service: 0n, topup: 0n, other: 0n };
  for (const row of incomeByCategory) byBucket[bucketForKey(keyOf.get((row.categoryName ?? "").toLowerCase()))] += row._sum.amount ?? 0n;
  // Record-only service income is entered separately. Legacy job payments/refunds must
  // not reduce that income a second time; their wallet cash history remains unchanged.
  const repair = recordOnly ? 0n : (repairIn._sum.amount ?? 0n) - (repairOut._sum.amount ?? 0n);
  const topupSales = topup._sum.cashAmount ?? 0n;
  const pawnIncome = pawnInterest.reduce(
    (total, row) => total + (row.direction === "DEBIT" ? 1n : -1n) * (row._sum.amount ?? 0n),
    pawnCredit._sum.amount ?? 0n,
  );
  const out = {
    sales: sales + byBucket.sales,
    service: repair + byBucket.service,
    topup: topupSales + byBucket.topup,
    other: byBucket.other + pawnIncome,
  };
  // Repair money and Daily Service income are one line, as the report adds them up.
  const isService = (name: string | null) => bucketForKey(keyOf.get((name ?? "").toLowerCase())) === "service";
  const lines: DayLine[] = [
    { label: "POS sales", amount: sales },
    { label: "Service / repair", amount: out.service },
    { label: "Top-up & Bill sales", amount: topupSales },
    { label: PAWN_INTEREST_LABEL, amount: pawnIncome },
    ...incomeByCategory.filter((row) => !isService(row.categoryName)).map((row) => ({ label: row.categoryName ?? "Other income", amount: row._sum.amount ?? 0n })),
  ].filter((l) => l.amount !== 0n);
  // serviceIncome: what was put in as Daily Service income (Other income), on its own.
  return { ...out, total: out.sales + out.service + out.topup + out.other, lines, serviceIncome: byBucket.service };
}

/** What went out on a day, by expense category, biggest first. */
export async function computeDayExpense(tx: Tx, businessId: string, date: string, branchIds?: string[], knownCurrency?: Currency) {
  const main = knownCurrency ?? (await businessCurrency(businessId, tx));
  const rows = await tx.incomeExpense.groupBy({
    by: ["categoryName"],
    where: { businessId, deletedAt: null, type: "EXPENSE", status: "COMPLETED", date, currency: main, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
    _sum: { amount: true },
  });
  const lines: DayLine[] = rows
    .map((row) => ({ label: row.categoryName ?? "Expense", amount: row._sum.amount ?? 0n }))
    .filter((l) => l.amount !== 0n)
    .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  return { total: lines.reduce((t, l) => t + l.amount, 0n), lines };
}
