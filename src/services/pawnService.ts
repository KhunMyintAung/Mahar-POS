import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { branchScope, type AuthUser } from "@/lib/auth";
import { todayBusinessDate } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import { DEFAULT_PAWN_TERMS, maxPawnPrincipal, pawnDueDate, pawnInterest, PAWN_INTEREST_LABEL, type PawnTerms } from "@/lib/pawnTerms";
import { prisma, type Tx } from "@/lib/prisma";
import { nextNumber } from "@/lib/sequence";
import { assertDateOpen } from "./closeGuard";
import { postLedger } from "./walletService";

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
}

export type PawnAction = { action: "REDEEM"; walletId: string; quotedInterest: string }
  | { action: "EXTEND"; until: string; reason: string }
  | { action: "FORFEIT"; reason: string };

async function pawnWallet(tx: Tx, user: AuthUser, walletId: string) {
  const wallet = await tx.wallet.findFirst({
    where: { id: walletId, businessId: user.businessId, active: true, deletedAt: null, ...branchScope(user) },
    select: { id: true, branchId: true, currency: true },
  });
  if (!wallet?.branchId) throw new ApiError(422, "Choose an active wallet in a branch you can access");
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
  };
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
    const saved = await prisma.pawn.findFirst({ where: { id: input.id, businessId: user.businessId, createdById: user.id, ...branchScope(user) } });
    if (saved && Object.entries(details).every(([key, value]) => saved[key as keyof typeof details] === value)) return saved;
    throw new ApiError(409, "This intake or serial number is already recorded");
  }
}

export async function changePawn(user: AuthUser, id: string, input: PawnAction) {
  if (input.action !== "REDEEM" && user.roleName !== "Owner") {
    throw new ApiError(403, "Only the owner can extend or close an overdue pawn");
  }
  const date = todayBusinessDate();
  return prisma.$transaction(async (tx) => {
    const pawn = await tx.pawn.findFirst({ where: { id, businessId: user.businessId, ...branchScope(user) } });
    if (!pawn) throw new ApiError(404, "Pawn not found");
    if (pawn.status !== "ACTIVE") throw new ApiError(409, "This pawn is already closed");
    const effectiveDue = pawn.graceUntil ?? pawn.dueDate;
    const unchanged = { id, status: "ACTIVE", graceUntil: pawn.graceUntil };

    if (input.action === "EXTEND") {
      if (date <= effectiveDue) throw new ApiError(422, "The redemption deadline has not passed");
      if (input.until < date) throw new ApiError(422, "Choose a later redemption deadline");
      const result = await tx.pawn.updateMany({ where: unchanged, data: { graceUntil: input.until } });
      if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");
      await audit(tx, {
        businessId: user.businessId, userId: user.id, branchId: pawn.branchId, action: "EXTEND",
        module: "pawn", resourceType: "Pawn", resourceId: id, reason: input.reason,
        before: { effectiveDue }, after: { effectiveDue: input.until },
      });
      return;
    }

    if (input.action === "FORFEIT" && date <= effectiveDue) throw new ApiError(422, "The redemption deadline has not passed");
    if (input.action === "REDEEM" && date > effectiveDue) throw new ApiError(422, "An owner must extend the deadline before redemption");
    const wallet = input.action === "REDEEM" ? await pawnWallet(tx, user, input.walletId) : null;
    if (wallet && (wallet.branchId !== pawn.branchId || wallet.currency !== pawn.currency)) {
      throw new ApiError(422, "Choose a wallet in the same branch and currency");
    }
    if (wallet) await assertDateOpen(tx, pawn.branchId, date);
    const interestPaid = wallet ? pawnInterest(pawn.principal, pawn.date, date, pawn) : null;
    if (input.action === "REDEEM" && interestPaid?.toString() !== input.quotedInterest) {
      throw new ApiError(409, "The interest amount changed. Check the updated total before redeeming.");
    }
    const status = wallet ? "REDEEMED" : "FORFEITED";
    const result = await tx.pawn.updateMany({
      where: unchanged,
      data: { status, closedDate: date, interestPaid, receiveWalletId: wallet?.id },
    });
    if (result.count !== 1) throw new ApiError(409, "Pawn changed. Please refresh and try again.");

    if (wallet) {
      const base = { businessId: user.businessId, createdById: user.id, walletId: wallet.id, direction: "DEBIT" as const, refId: id };
      await postLedger(tx, { ...base, amount: pawn.principal, refType: "PAWN_REDEMPTION", description: pawn.txnNo });
      if (interestPaid && interestPaid > 0n) {
        await postLedger(tx, { ...base, amount: interestPaid, refType: "PAWN_INTEREST", description: `${PAWN_INTEREST_LABEL} · ${pawn.txnNo}` });
      }
    }
    await audit(tx, {
      businessId: user.businessId, userId: user.id, branchId: pawn.branchId, action: input.action,
      module: "pawn", resourceType: "Pawn", resourceId: id,
      ...(input.action === "FORFEIT" ? { reason: input.reason } : {}),
      after: { status, closedDate: date, interestPaid },
    });
  });
}
