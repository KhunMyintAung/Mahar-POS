import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { branchScope, type AuthUser } from "@/lib/auth";
import { todayBusinessDate } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import { DEFAULT_PAWN_TERMS, maxPawnPrincipal, pawnBalance, pawnDueDate, pawnInterestDue, pawnMonthlyInterest, pawnRedemption, PAWN_INTEREST_LABEL, splitPawnInterestPayment, type PawnTerms } from "@/lib/pawnTerms";
import { prisma, type Tx } from "@/lib/prisma";
import { nextNumber } from "@/lib/sequence";
import { assertDateOpen } from "./closeGuard";
import { postLedger } from "./walletService";
import { toPawnTransaction } from "./pawnTransactionService";

interface Intake {
  id: string;
  customerName: string;
  customerPhone?: string;
  itemName: string;
  serial?: string;
  condition: string;
  marketValue: string;
  principal: string;
  walletId: string;
  dueDate?: string;
}

type RenewalQuote = { quotedDeadline: string; quotedInterest: string };
export type PawnAction = ({ action: "REDEEM"; walletId: string; quotedInterest: string; quotedDeadline?: string }
  | ({ action: "RENEW_PAID"; walletId?: string } & RenewalQuote)
  | ({ action: "RENEW_UNPAID" } & RenewalQuote)
  | { action: "FORFEIT"; reason: string; walletId?: string }
  | { action: "PAY_INTEREST"; walletId: string; amount: string; quotedVersion: number })
  & { quotedVersion?: number };

async function pawnWallet(tx: Tx, user: AuthUser, walletId: string, pawn?: { branchId: string; currency: string }) {
  const wallet = await tx.wallet.findFirst({
    where: { id: walletId, businessId: user.businessId, active: true, deletedAt: null, ...branchScope(user) },
    select: { id: true, branchId: true, currency: true, name: true },
  });
  if (!wallet?.branchId) throw new ApiError(422, "Choose an active wallet in a branch you can access");
  if (pawn && (wallet.branchId !== pawn.branchId || wallet.currency !== pawn.currency)) {
    throw new ApiError(422, "Choose a wallet in the same branch and currency");
  }
  const branch = await tx.branch.findFirst({ where: { id: wallet.branchId, businessId: user.businessId, active: true }, select: { id: true } });
  if (!branch) throw new ApiError(422, "Choose an active wallet in a branch you can access");
  return { ...wallet, branchId: branch.id };
}

export async function acceptPawn(user: AuthUser, input: Intake, terms: PawnTerms = DEFAULT_PAWN_TERMS) {
  const marketValue = toMinor(input.marketValue);
  const principal = toMinor(input.principal);
  if (marketValue <= 0n || principal <= 0n || principal > maxPawnPrincipal(marketValue, terms.advanceLimitBps)) {
    throw new ApiError(422, "Enter a positive advance within the allowed limit");
  }
  const date = todayBusinessDate();
  const details = {
    customerName: input.customerName, customerPhone: input.customerPhone || null,
    itemName: input.itemName, serial: input.serial?.toUpperCase() || null, condition: input.condition,
    marketValue, principal, payoutWalletId: input.walletId,
    ...(input.dueDate ? { dueDate: input.dueDate } : {}),
  };
  async function findRetry() {
    const saved = await prisma.pawn.findFirst({ where: { id: input.id, businessId: user.businessId, createdById: user.id, ...branchScope(user) } });
    return saved && Object.entries(details).every(([key, value]) => saved[key as keyof typeof details] === value) ? saved : null;
  }
  if (input.dueDate && input.dueDate < date) {
    const saved = await findRetry();
    if (saved) return saved;
    throw new ApiError(422, "The redemption deadline must be on or after the intake date");
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const wallet = await pawnWallet(tx, user, input.walletId);
      await assertDateOpen(tx, wallet.branchId, date);
      const pawn = await tx.pawn.create({
        data: {
          id: input.id, businessId: user.businessId, branchId: wallet.branchId, createdById: user.id,
          txnNo: await nextNumber(tx, user.businessId, "PAWN"), date, dueDate: pawnDueDate(date, terms.termDays),
          currency: wallet.currency, ...details, ...terms,
        },
      });
      await postLedger(tx, {
        businessId: user.businessId, createdById: user.id, walletId: wallet.id,
        direction: "CREDIT", amount: principal, refType: "PAWN_ADVANCE", refId: pawn.id, description: pawn.txnNo,
      });
      await audit(tx, {
        businessId: user.businessId, userId: user.id, branchId: pawn.branchId,
        action: "CREATE", module: "pawn", resourceType: "Pawn", resourceId: pawn.id,
        after: { txnNo: pawn.txnNo, principal, currency: pawn.currency, dueDate: pawn.dueDate },
      });
      return pawn;
    });
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== "P2002") throw error;
    const saved = await findRetry();
    if (saved) return saved;
    throw new ApiError(409, "This intake or serial number is already recorded");
  }
}

export async function changePawn(user: AuthUser, id: string, input: PawnAction) {
  if (input.action !== "REDEEM" && input.action !== "PAY_INTEREST" && user.roleName !== "Owner") {
    throw new ApiError(403, "Only the owner can extend or close an overdue pawn");
  }
  const date = todayBusinessDate();
  return prisma.$transaction(async (tx) => {
    const pawn = await tx.pawn.findFirst({ where: { id, businessId: user.businessId, ...branchScope(user) } });
    if (!pawn) throw new ApiError(404, "Pawn not found");
    if (pawn.status !== "ACTIVE") throw new ApiError(409, "This pawn is already closed");
    const effectiveDue = pawn.graceUntil ?? pawn.dueDate;
    const unchanged = { id, status: "ACTIVE", version: pawn.version };
    if ((input.quotedVersion !== undefined && input.quotedVersion !== pawn.version)
      || ("quotedDeadline" in input && input.quotedDeadline !== undefined && effectiveDue !== input.quotedDeadline)) {
      throw new ApiError(409, "Pawn changed. Please refresh and try again.");
    }
    const ledger = { businessId: user.businessId, createdById: user.id, direction: "DEBIT" as const, refId: id };
    const auditContext = { businessId: user.businessId, userId: user.id, branchId: pawn.branchId, action: input.action, module: "pawn", resourceType: "Pawn", resourceId: id };
    const interestDescription = `${PAWN_INTEREST_LABEL} · ${pawn.txnNo}`;
    const creditDescription = `Prepaid interest · ${pawn.txnNo}`;
    async function saveTransaction(after: unknown, before?: unknown, reason?: string) {
      const entry = await audit(tx, { ...auditContext, before, after, reason });
      const updated = await tx.pawn.findUniqueOrThrow({ where: { id } });
      return { ...updated, transaction: toPawnTransaction(entry) };
    }

    if (input.action === "PAY_INTEREST") {
      const amount = toMinor(input.amount);
      if (amount <= 0n) throw new ApiError(422, "Enter a payment greater than zero");
      const wallet = await pawnWallet(tx, user, input.walletId, pawn);
      await assertDateOpen(tx, pawn.branchId, date);
      const { applied, credit } = splitPawnInterestPayment(amount, pawnInterestDue(pawn));
      const result = await tx.pawn.updateMany({
        where: unchanged,
        data: {
          periodInterestPaid: { increment: applied }, interestCredit: { increment: credit },
          interestPaid: (pawn.interestPaid ?? 0n) + applied, version: { increment: 1 },
        },
      });
      if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");
      if (applied > 0n) await postLedger(tx, {
        ...ledger, walletId: wallet.id, amount: applied, refType: "PAWN_INTEREST", description: interestDescription,
      });
      if (credit > 0n) await postLedger(tx, {
        ...ledger, walletId: wallet.id, amount: credit, refType: "PAWN_INTEREST_CREDIT", description: creditDescription,
      });
      return saveTransaction({
        amount, applied, credit, walletId: wallet.id, walletName: wallet.name, due: effectiveDue,
        remainingInterest: pawnInterestDue(pawn) - applied, interestCredit: pawn.interestCredit + credit,
      });
    }

    if (input.action === "RENEW_PAID" || input.action === "RENEW_UNPAID") {
      if (date < effectiveDue) throw new ApiError(422, "You can renew on or after the redemption deadline");
      const balance = pawnBalance(pawn);
      const interest = pawnInterestDue(pawn);
      if (interest.toString() !== input.quotedInterest) {
        throw new ApiError(409, "The interest amount changed. Check the updated amount.");
      }
      const graceUntil = pawnDueDate(effectiveDue);
      const paid = input.action === "RENEW_PAID";
      const wallet = paid && interest > 0n ? await pawnWallet(tx, user, input.walletId ?? "", pawn) : null;
      const capitalizedInterest = paid ? pawn.capitalizedInterest : pawn.capitalizedInterest + interest;
      const newDue = pawnMonthlyInterest(balance + (paid ? 0n : interest), pawn.monthlyRateBps);
      const { applied, credit } = splitPawnInterestPayment(pawn.interestCredit, newDue);
      if (wallet || applied > 0n) await assertDateOpen(tx, pawn.branchId, date);
      const recognized = (wallet ? interest : 0n) + applied;
      const interestPaid = recognized > 0n ? (pawn.interestPaid ?? 0n) + recognized : pawn.interestPaid;
      const result = await tx.pawn.updateMany({
        where: unchanged,
        data: {
          graceUntil, renewedFrom: effectiveDue, capitalizedInterest, interestPaid,
          periodInterestPaid: applied, interestCredit: credit, version: { increment: 1 },
        },
      });
      if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");
      if (wallet) await postLedger(tx, {
        ...ledger, walletId: wallet.id, amount: interest, refType: "PAWN_INTEREST",
        description: interestDescription,
      });
      if (applied > 0n) await tx.pawnInterestCreditApplication.create({ data: { pawnId: id, amount: applied, date } });
      return saveTransaction({
        effectiveDue: graceUntil, capitalizedInterest, interestPaid, walletId: wallet?.id, walletName: wallet?.name,
        interest, creditApplied: applied, interestCredit: credit, remainingInterest: newDue - applied,
      }, { effectiveDue, capitalizedInterest: pawn.capitalizedInterest, interestPaid: pawn.interestPaid });
    }

    if (input.action === "FORFEIT" && date <= effectiveDue) throw new ApiError(422, "The redemption deadline has not passed");
    if (input.action === "REDEEM" && date > effectiveDue) throw new ApiError(422, "An owner must extend the deadline before redemption");
    const redeem = input.action === "REDEEM";
    const redemption = redeem ? pawnRedemption(pawn, date) : null;
    const wallet = redeem || pawn.interestCredit > 0n ? await pawnWallet(tx, user, input.walletId ?? "", pawn) : null;
    if (wallet) await assertDateOpen(tx, pawn.branchId, date);
    const interestToCollect = redemption?.interestToCollect ?? 0n;
    const refundInterest = redemption?.refundInterest ?? 0n;
    const refundCredit = pawn.interestCredit;
    if (input.action === "REDEEM" && interestToCollect.toString() !== input.quotedInterest) {
      throw new ApiError(409, "The interest amount changed. Check the updated total before redeeming.");
    }
    const interestPaid = redeem ? (pawn.interestPaid ?? 0n) + interestToCollect - refundInterest : pawn.interestPaid;
    const status = redeem ? "REDEEMED" : "FORFEITED";
    const result = await tx.pawn.updateMany({
      where: unchanged,
      data: { status, closedDate: date, interestPaid, interestCredit: 0n, receiveWalletId: wallet?.id, version: { increment: 1 } },
    });
    if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");

    if (wallet) {
      const base = { ...ledger, walletId: wallet.id };
      if (redeem) await postLedger(tx, { ...base, amount: pawn.principal, refType: "PAWN_REDEMPTION", description: pawn.txnNo });
      if (interestToCollect > 0n) {
        await postLedger(tx, { ...base, amount: interestToCollect, refType: "PAWN_INTEREST", description: interestDescription });
      }
      if (refundInterest > 0n) await postLedger(tx, { ...base, direction: "CREDIT", amount: refundInterest, refType: "PAWN_INTEREST", description: interestDescription });
      if (refundCredit > 0n) await postLedger(tx, { ...base, direction: "CREDIT", amount: refundCredit, refType: "PAWN_INTEREST_CREDIT", description: creditDescription });
    }
    return saveTransaction({
      status, closedDate: date, interestPaid, refundInterest, refundCredit,
      principalReceived: redeem ? pawn.principal : 0n, interestReceived: interestToCollect,
      walletId: wallet?.id, walletName: wallet?.name,
    }, undefined, input.action === "FORFEIT" ? input.reason : undefined);
  });
}
