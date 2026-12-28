import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { branchScope, type AuthUser } from "@/lib/auth";
import { todayBusinessDate } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import { DEFAULT_PAWN_TERMS, maxPawnPrincipal, pawnBalance, pawnDueDate, pawnInterestDiscount, pawnInterestDue, pawnMonthlyInterest, pawnRedemption, pawnTopUpHeadroom, PAWN_INTEREST_LABEL, splitPawnInterestPayment, type PawnTerms } from "@/lib/pawnTerms";
import { prisma, type Tx } from "@/lib/prisma";
import { nextNumber } from "@/lib/sequence";
import { assertDateOpen } from "./closeGuard";
import { postLedger } from "./walletService";
import { toPawnTransaction } from "./pawnTransactionService";
import { idempotencyKey, recordAttempt } from "@/lib/idempotency";

export interface PawnPayout { walletId: string; amount: string }

interface Intake {
  id: string;
  customerName: string;
  customerPhone?: string;
  itemName: string;
  serial?: string;
  condition: string;
  marketValue: string;
  principal: string;
  walletId?: string;
  /** Split the advance across up to two wallets; amounts must total the principal. */
  payouts?: PawnPayout[];
  dueDate?: string;
}

export interface PawnEdit {
  customerName?: string;
  customerPhone?: string;
  itemName?: string;
  serial?: string;
  condition?: string;
  marketValue?: string;
  dueDate?: string;
  quotedVersion: number;
}

type RenewalQuote = { quotedDeadline: string; quotedInterest: string };
export type PawnAction = ({ action: "REDEEM"; walletId: string; quotedInterest: string; quotedDeadline?: string; interestAmount?: string; interestNote?: string }
  | ({ action: "RENEW_PAID"; walletId?: string } & RenewalQuote)
  | ({ action: "RENEW_UNPAID" } & RenewalQuote)
  | { action: "FORFEIT"; reason: string; walletId?: string }
  | { action: "PAY_INTEREST"; walletId: string; amount: string; quotedVersion: number }
  | { action: "TOP_UP"; amount: string; payouts: PawnPayout[]; quotedVersion: number })
  & { quotedVersion?: number; clientRef?: string };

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

/** Validate a one/two-wallet payout split: distinct wallets, each positive,
 * same branch and currency, totalling the amount paid out. */
async function resolvePayouts(tx: Tx, user: AuthUser, payouts: PawnPayout[], total: bigint, pawn?: { branchId: string; currency: string }) {
  if (!payouts.length || payouts.length > 2) throw new ApiError(422, "Pay out from one or two wallets");
  if (new Set(payouts.map((entry) => entry.walletId)).size !== payouts.length) {
    throw new ApiError(422, "Choose two different wallets for a split payout");
  }
  const amounts = payouts.map((entry) => toMinor(entry.amount));
  if (amounts.some((amount) => amount <= 0n) || amounts.reduce((sum, amount) => sum + amount, 0n) !== total) {
    throw new ApiError(422, "The wallet amounts must add up to the amount paid out");
  }
  const wallets = [];
  for (const [index, entry] of payouts.entries()) {
    const wallet = await pawnWallet(tx, user, entry.walletId, pawn);
    if (wallets.length && (wallet.branchId !== wallets[0].branchId || wallet.currency !== wallets[0].currency)) {
      throw new ApiError(422, "Choose wallets in the same branch and currency");
    }
    wallets.push({ ...wallet, amount: amounts[index] });
  }
  return wallets;
}

export async function acceptPawn(user: AuthUser, input: Intake, terms: PawnTerms = DEFAULT_PAWN_TERMS) {
  const marketValue = toMinor(input.marketValue);
  const principal = toMinor(input.principal);
  if (marketValue <= 0n || principal <= 0n || principal > maxPawnPrincipal(marketValue, terms.advanceLimitBps)) {
    throw new ApiError(422, "Enter a positive advance within the allowed limit");
  }
  const date = todayBusinessDate();
  const payoutInput = input.payouts?.length ? input.payouts
    : input.walletId ? [{ walletId: input.walletId, amount: input.principal }] : [];
  if (!payoutInput.length) throw new ApiError(422, "Choose a payout wallet");
  const details = {
    customerName: input.customerName, customerPhone: input.customerPhone || null,
    itemName: input.itemName, serial: input.serial?.toUpperCase() || null, condition: input.condition,
    marketValue, principal, payoutWalletId: payoutInput[0].walletId,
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
      const payouts = await resolvePayouts(tx, user, payoutInput, principal);
      const wallet = payouts[0];
      await assertDateOpen(tx, wallet.branchId, date);
      const pawn = await tx.pawn.create({
        data: {
          id: input.id, businessId: user.businessId, branchId: wallet.branchId, createdById: user.id,
          txnNo: await nextNumber(tx, user.businessId, "PAWN"), date, dueDate: pawnDueDate(date, terms.termDays),
          currency: wallet.currency, ...details, ...terms,
        },
      });
      for (const payout of payouts) await postLedger(tx, {
        businessId: user.businessId, createdById: user.id, walletId: payout.id,
        direction: "CREDIT", amount: payout.amount, refType: "PAWN_ADVANCE", refId: pawn.id, description: pawn.txnNo,
      });
      await audit(tx, {
        businessId: user.businessId, userId: user.id, branchId: pawn.branchId,
        action: "CREATE", module: "pawn", resourceType: "Pawn", resourceId: pawn.id,
        after: { txnNo: pawn.txnNo, principal, currency: pawn.currency, dueDate: pawn.dueDate,
          payouts: payouts.map((payout) => ({ walletId: payout.id, walletName: payout.name, amount: payout.amount })) },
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
  if (input.action !== "REDEEM" && input.action !== "PAY_INTEREST" && input.action !== "TOP_UP" && user.roleName !== "Owner") {
    throw new ApiError(403, "Only the owner can extend or close an overdue pawn");
  }
  const date = todayBusinessDate();
  const attemptKind = `pawn.${input.action.toLowerCase()}`;
  try {
  return await prisma.$transaction(async (tx) => {
    const pawn = await tx.pawn.findFirst({ where: { id, businessId: user.businessId, ...branchScope(user) } });
    if (!pawn) throw new ApiError(404, "Pawn not found");
    // Same attempt sent again (double tap / lost reply): answer with the
    // transaction already recorded, even though the pawn may now be closed.
    if (input.clientRef) {
      const prior = await tx.clientOp.findUnique({
        where: { clientRef: idempotencyKey(attemptKind, user.businessId, input.clientRef) },
      });
      if (prior?.refId) {
        const entry = await tx.auditLog.findUnique({ where: { id: prior.refId } });
        if (entry) return { ...pawn, transaction: toPawnTransaction(entry), duplicate: true };
        throw new ApiError(409, "This transaction was already recorded; please refresh");
      }
    }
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
      await recordAttempt(tx, attemptKind, user.businessId, input.clientRef, entry.id);
      const updated = await tx.pawn.findUniqueOrThrow({ where: { id } });
      return { ...updated, transaction: toPawnTransaction(entry) };
    }

    if (input.action === "TOP_UP") {
      // The customer takes more of the allowed advance before the term ends.
      // Interest is flat per period on the balance, so raising the principal
      // raises this period's interest on the new total; interest already paid
      // this period stays credited against it.
      if (date > effectiveDue) throw new ApiError(422, "The deadline has passed. Extend the pawn before a top-up.");
      const amount = toMinor(input.amount);
      if (amount <= 0n) throw new ApiError(422, "Enter a top-up greater than zero");
      if (amount > pawnTopUpHeadroom(pawn)) {
        throw new ApiError(422, "That exceeds the maximum advance for this item");
      }
      const payouts = await resolvePayouts(tx, user, input.payouts, amount, pawn);
      await assertDateOpen(tx, pawn.branchId, date);
      const result = await tx.pawn.updateMany({
        where: unchanged,
        data: { principal: { increment: amount }, version: { increment: 1 } },
      });
      if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");
      for (const payout of payouts) await postLedger(tx, {
        businessId: user.businessId, createdById: user.id, walletId: payout.id,
        direction: "CREDIT", amount: payout.amount, refType: "PAWN_ADVANCE", refId: id,
        description: `${pawn.txnNo} · top-up`,
      });
      const updated = { ...pawn, principal: pawn.principal + amount };
      return saveTransaction({
        amount, principalBefore: pawn.principal, principalAfter: updated.principal,
        payouts: payouts.map((payout) => ({ walletId: payout.id, walletName: payout.name, amount: payout.amount })),
        walletId: payouts[0].id, walletName: payouts[0].name,
        interestDue: pawnInterestDue(updated), remainingInterest: pawnInterestDue(updated),
        interestCredit: pawn.interestCredit, due: effectiveDue,
      }, { principal: pawn.principal });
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
    const refundInterest = redemption?.refundInterest ?? 0n;
    const refundCredit = pawn.interestCredit;
    if (input.action === "REDEEM" && (redemption?.interestToCollect ?? 0n).toString() !== input.quotedInterest) {
      throw new ApiError(409, "The interest amount changed. Check the updated total before redeeming.");
    }
    // Interest may be set to any amount at redemption, below or above the
    // calculated amount: the adjusted amount replaces the calculated current
    // interest, so the wallet ledger, interestPaid and interest-income
    // reports all record what was actually collected.
    const calculatedInterest = redemption?.currentInterest ?? 0n;
    const adjustedInterest = redeem && input.interestAmount !== undefined ? toMinor(input.interestAmount) : calculatedInterest;
    const interestDiscount = redeem ? pawnInterestDiscount(calculatedInterest, adjustedInterest) : 0n;
    if (interestDiscount === null) {
      throw new ApiError(422, "အတိုးငွေ မှန်ကန်စွာ ထည့်ပါ။");
    }
    const interestToCollect = redeem
      ? (redemption?.interestToCollect ?? 0n) - calculatedInterest + adjustedInterest
      : 0n;
    const interestNote = redeem ? input.interestNote?.trim() || undefined : undefined;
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
        await postLedger(tx, { ...base, amount: interestToCollect, refType: "PAWN_INTEREST",
          description: interestDiscount > 0n ? `${interestDescription} · interest discount` : interestDescription });
      }
      if (refundInterest > 0n) await postLedger(tx, { ...base, direction: "CREDIT", amount: refundInterest, refType: "PAWN_INTEREST", description: interestDescription });
      if (refundCredit > 0n) await postLedger(tx, { ...base, direction: "CREDIT", amount: refundCredit, refType: "PAWN_INTEREST_CREDIT", description: creditDescription });
    }
    return saveTransaction({
      status, closedDate: date, interestPaid, refundInterest, refundCredit,
      principalReceived: redeem ? pawn.principal : 0n, interestReceived: interestToCollect,
      ...(redeem ? { calculatedInterest, adjustedInterest, interestDiscount, interestNote } : {}),
      walletId: wallet?.id, walletName: wallet?.name,
    }, undefined, input.action === "FORFEIT" ? input.reason : adjustedInterest !== calculatedInterest ? interestNote : undefined);
  });
  } catch (error) {
    // Racing second send lost on the attempt key: its transaction rolled
    // back, so answer with the winner's recorded transaction.
    if (input.clientRef && (error as { code?: string })?.code === "P2002") {
      const prior = await prisma.clientOp.findUnique({
        where: { clientRef: idempotencyKey(attemptKind, user.businessId, input.clientRef) },
      });
      if (prior) return changePawn(user, id, input);
    }
    throw error;
  }
}

/** Fix pawn details. Principal and interest never change here: extra money
 * goes through TOP_UP, and the market value / deadline are owner-only. */
export async function editPawn(user: AuthUser, id: string, input: PawnEdit) {
  const date = todayBusinessDate();
  return prisma.$transaction(async (tx) => {
    const pawn = await tx.pawn.findFirst({ where: { id, businessId: user.businessId, ...branchScope(user) } });
    if (!pawn) throw new ApiError(404, "Pawn not found");
    if (input.quotedVersion !== pawn.version) throw new ApiError(409, "Pawn changed. Please refresh and try again.");
    const effectiveDue = pawn.graceUntil ?? pawn.dueDate;
    const data: Record<string, unknown> = {};
    const text = (key: "customerName" | "itemName" | "condition", value?: string) => {
      if (value !== undefined && value.trim() && value.trim() !== pawn[key]) data[key] = value.trim();
    };
    text("customerName", input.customerName);
    text("itemName", input.itemName);
    text("condition", input.condition);
    if (input.customerPhone !== undefined && (input.customerPhone.trim() || null) !== pawn.customerPhone) {
      data.customerPhone = input.customerPhone.trim() || null;
    }
    if (input.serial !== undefined && (input.serial.trim().toUpperCase() || null) !== pawn.serial) {
      data.serial = input.serial.trim().toUpperCase() || null;
    }
    if (input.marketValue !== undefined) {
      const marketValue = toMinor(input.marketValue);
      if (marketValue !== pawn.marketValue) {
        if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can change the market value");
        if (pawn.status !== "ACTIVE") throw new ApiError(409, "This pawn is already closed");
        if (marketValue <= 0n || pawn.principal > maxPawnPrincipal(marketValue, pawn.advanceLimitBps)) {
          throw new ApiError(422, "The advance already taken exceeds the limit for that value");
        }
        data.marketValue = marketValue;
      }
    }
    if (input.dueDate !== undefined && input.dueDate !== effectiveDue) {
      if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can change the redemption deadline");
      if (pawn.status !== "ACTIVE") throw new ApiError(409, "This pawn is already closed");
      if (input.dueDate < pawn.date) throw new ApiError(422, "The redemption deadline must be on or after the intake date");
      if (input.dueDate < date && date <= effectiveDue) throw new ApiError(422, "The redemption deadline cannot move into the past");
      data[pawn.graceUntil ? "graceUntil" : "dueDate"] = input.dueDate;
    }
    if (!Object.keys(data).length) return pawn;
    const before = Object.fromEntries(Object.keys(data).map((key) => [key, pawn[key as keyof typeof pawn]]));
    const result = await tx.pawn.updateMany({
      where: { id, status: pawn.status, version: pawn.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");
    await audit(tx, {
      businessId: user.businessId, userId: user.id, branchId: pawn.branchId,
      action: "EDIT", module: "pawn", resourceType: "Pawn", resourceId: id, before, after: data,
    });
    return tx.pawn.findUniqueOrThrow({ where: { id } });
  });
}
