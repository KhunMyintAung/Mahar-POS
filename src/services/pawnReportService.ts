import { ApiError } from "@/lib/api";
import { branchScope, can, canAccessBranch, type AuthUser } from "@/lib/auth";
import { monthRangeUtc, todayBusinessDate } from "@/lib/dates";
import { pawnBalance, pawnInterestDue } from "@/lib/pawnTerms";
import { prisma } from "@/lib/prisma";
import { businessCurrency } from "./currencyService";

const cashTypes = ["PAWN_ADVANCE", "PAWN_REDEMPTION", "PAWN_INTEREST", "PAWN_INTEREST_CREDIT"];

export interface PawnCurrencyReport<Money = string> {
  currency: string;
  activeCount: number;
  overdueCount: number;
  marketValue: Money;
  principalDue: Money;
  interestDue: Money;
  receivable: Money;
  prepaidHeld: Money;
  advanced: Money;
  principalRepaid: Money;
  interestCollected: Money;
  prepaidCollected: Money;
  prepaidApplied: Money;
  refunds: Money;
  interestIncome: Money;
  cashNet: Money;
}

export interface PawnReport<Money = string> {
  month: string;
  today: string;
  currencies: PawnCurrencyReport<Money>[];
}

export async function buildPawnReport(user: AuthUser, month: string, branchId?: string): Promise<PawnReport<bigint>> {
  if (user.roleName !== "Owner" && !can(user, "report.view")) throw new ApiError(403, "You do not have permission to view pawn reports");
  if (branchId && !canAccessBranch(user, branchId)) throw new ApiError(403, "No access to this branch");

  const scope = { businessId: user.businessId, ...(branchId ? { branchId } : branchScope(user)) };
  const today = todayBusinessDate();
  const range = monthRangeUtc(month);
  return prisma.$transaction(async (tx) => {
    const [pawns, ledger, applications, primaryCurrency] = await Promise.all([
      tx.pawn.findMany({
        where: { ...scope, status: "ACTIVE" },
        select: {
          currency: true, marketValue: true, principal: true, capitalizedInterest: true, periodInterestPaid: true,
          earlyDays: true, earlyRateBps: true, monthlyRateBps: true, date: true, dueDate: true, graceUntil: true, interestCredit: true,
        },
      }),
      tx.walletLedgerEntry.findMany({
        where: { ...scope, refType: { in: [...cashTypes, "REVERSAL"] }, createdAt: range },
        select: { refType: true, refId: true, direction: true, amount: true, wallet: { select: { currency: true } } },
      }),
      tx.pawnInterestCreditApplication.findMany({
        where: { pawn: scope, date: { startsWith: `${month}-` } },
        select: { amount: true, pawn: { select: { currency: true } } },
      }),
      businessCurrency(user.businessId, tx),
    ]);

    const byCurrency = new Map<string, PawnCurrencyReport<bigint>>();
    function totals(currency: string) {
      let row = byCurrency.get(currency);
      if (!row) {
        row = {
          currency, activeCount: 0, overdueCount: 0, marketValue: 0n,
          principalDue: 0n, interestDue: 0n, receivable: 0n, prepaidHeld: 0n,
          advanced: 0n, principalRepaid: 0n, interestCollected: 0n, prepaidCollected: 0n,
          prepaidApplied: 0n, refunds: 0n, interestIncome: 0n, cashNet: 0n,
        };
        byCurrency.set(currency, row);
      }
      return row;
    }

    for (const pawn of pawns) {
      const row = totals(pawn.currency);
      row.activeCount++;
      if (today > (pawn.graceUntil ?? pawn.dueDate)) row.overdueCount++;
      row.marketValue += pawn.marketValue;
      row.principalDue += pawnBalance(pawn);
      row.interestDue += pawnInterestDue(pawn);
      row.prepaidHeld += pawn.interestCredit;
    }

    // A reversal is recorded on its own date and backs out its original category.
    const reversedIds = ledger.flatMap((entry) => entry.refType === "REVERSAL" && entry.refId ? [entry.refId] : []);
    const originals = reversedIds.length ? await tx.walletLedgerEntry.findMany({
      where: { businessId: user.businessId, id: { in: reversedIds }, refType: { in: cashTypes } },
      select: { id: true, direction: true, refType: true },
    }) : [];
    const byId = new Map(originals.map((entry) => [entry.id, entry]));
    for (const entry of ledger) {
      const original = entry.refType === "REVERSAL" ? byId.get(entry.refId ?? "") : entry;
      if (!original) continue;
      const row = totals(entry.wallet.currency);
      const amount = original === entry ? entry.amount : -entry.amount;
      const received = original.direction === "DEBIT";
      row.cashNet += entry.direction === "DEBIT" ? entry.amount : -entry.amount;
      if (original.refType === "PAWN_ADVANCE") row.advanced += amount;
      if (original.refType === "PAWN_REDEMPTION") row.principalRepaid += amount;
      if (original.refType === "PAWN_INTEREST") {
        row.interestIncome += received ? amount : -amount;
        if (received) row.interestCollected += amount;
        else row.refunds += amount;
      }
      if (original.refType === "PAWN_INTEREST_CREDIT") {
        if (received) row.prepaidCollected += amount;
        else row.refunds += amount;
      }
    }
    for (const application of applications) {
      const row = totals(application.pawn.currency);
      row.prepaidApplied += application.amount;
      row.interestIncome += application.amount;
    }
    if (!byCurrency.size) totals(primaryCurrency);
    const currencies = [...byCurrency.values()].sort((a, b) =>
      Number(b.currency === primaryCurrency) - Number(a.currency === primaryCurrency) || a.currency.localeCompare(b.currency));
    for (const row of currencies) row.receivable = row.principalDue + row.interestDue;
    return { month, today, currencies };
  }, { isolationLevel: "RepeatableRead" });
}
