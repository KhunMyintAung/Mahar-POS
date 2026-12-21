import { ApiError } from "@/lib/api";
import { branchScope, type AuthUser } from "@/lib/auth";
import { PAWN_TRANSACTION_LABELS, type PawnTransaction, type PawnTransactionAction, type PawnTransactionPage } from "@/lib/pawnTransactions";
import { prisma } from "@/lib/prisma";

type TransactionAudit = { id: string; action: string; createdAt: Date; after: string | null; reason?: string | null };
type Settlement = { principal: bigint; interest: bigint; walletId: string | null };

function snapshot(value: string | null): Record<string, unknown> {
  try {
    const result: unknown = value ? JSON.parse(value) : null;
    return result && typeof result === "object" && !Array.isArray(result) ? result as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function amount(value: unknown) {
  return typeof value === "string" && /^\d+$/.test(value) ? BigInt(value) : null;
}

function label(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

export function toPawnTransaction(entry: TransactionAudit, settlement?: Settlement): PawnTransaction {
  const data = snapshot(entry.after);
  const action = entry.action as PawnTransactionAction;
  const walletId = label(data.walletId) ?? settlement?.walletId ?? null;
  const principal = action === "REDEEM" ? (amount(data.principalReceived) ?? settlement?.principal ?? 0n)
    : action === "TOP_UP" ? amount(data.amount) ?? 0n : 0n;
  const interestByAction = {
    PAY_INTEREST: amount(data.applied),
    RENEW_PAID: walletId ? amount(data.interest) : 0n,
    RENEW_UNPAID: 0n,
    REDEEM: amount(data.interestReceived) ?? settlement?.interest,
    FORFEIT: 0n,
    TOP_UP: 0n,
  };
  const interest = interestByAction[action] ?? 0n;
  const prepaid = action === "PAY_INTEREST" ? amount(data.credit) ?? 0n : 0n;
  const refund = (amount(data.refundCredit) ?? 0n) + (amount(data.refundInterest) ?? 0n);
  return {
    id: entry.id, action, createdAt: entry.createdAt.toISOString(),
    // A top-up pays money out, so it reads as a negative receipt.
    received: (action === "TOP_UP" ? -principal : principal + interest + prepaid).toString(), interest: interest.toString(), prepaid: prepaid.toString(),
    prepaidApplied: (amount(data.creditApplied) ?? 0n).toString(), principal: principal.toString(), refund: refund.toString(),
    remainingInterest: amount(data.remainingInterest)?.toString() ?? null,
    prepaidBalance: amount(data.interestCredit)?.toString() ?? null,
    deadline: label(data.due) ?? label(data.effectiveDue),
    walletId, walletName: label(data.walletName),
    interestDiscount: (amount(data.interestDiscount) ?? 0n).toString(),
    note: label(data.interestNote) ?? entry.reason ?? null,
  };
}

export async function listPawnTransactions(user: AuthUser, pawnId: string, page: number, pageSize: number): Promise<PawnTransactionPage> {
  const { businessId } = user;
  const pawn = await prisma.pawn.findFirst({
    where: { id: pawnId, businessId, ...branchScope(user) },
    select: {
      txnNo: true, customerName: true, itemName: true, currency: true, receiveWalletId: true,
      branch: { select: { name: true } },
    },
  });
  if (!pawn) throw new ApiError(404, "Pawn not found");
  const where = {
    businessId, module: "pawn", resourceType: "Pawn", resourceId: pawnId,
    action: { in: Object.keys(PAWN_TRANSACTION_LABELS) },
  };
  const [entries, total] = await Promise.all([
    prisma.auditLog.findMany({
      where, select: { id: true, action: true, createdAt: true, after: true, reason: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
    }),
    prisma.auditLog.count({ where }),
  ]);
  // Older redemption audits did not itemize principal and interest. The only
  // other cash interest for the pawn came from separately recorded payments.
  let settlement: Settlement | undefined;
  if (entries.some((entry) => entry.action === "REDEEM" && amount(snapshot(entry.after).principalReceived) === null)) {
    const [principal, interest, earlierPayments] = await Promise.all([
      prisma.walletLedgerEntry.findFirst({
        where: { businessId, refId: pawnId, refType: "PAWN_REDEMPTION", direction: "DEBIT" },
        select: { amount: true, walletId: true },
      }),
      prisma.walletLedgerEntry.aggregate({
        where: { businessId, refId: pawnId, refType: "PAWN_INTEREST", direction: "DEBIT" },
        _sum: { amount: true },
      }),
      prisma.auditLog.findMany({
        where: { ...where, action: { in: ["PAY_INTEREST", "RENEW_PAID"] } },
        select: { id: true, action: true, createdAt: true, after: true },
      }),
    ]);
    if (principal) {
      const paidBeforeRedemption = earlierPayments.reduce((sum, entry) => sum + BigInt(toPawnTransaction(entry).interest), 0n);
      const remaining = (interest._sum.amount ?? 0n) - paidBeforeRedemption;
      settlement = { principal: principal.amount, interest: remaining > 0n ? remaining : 0n, walletId: principal.walletId };
    }
  }
  const rows = entries.map((entry) => toPawnTransaction(entry, entry.action === "REDEEM" || entry.action === "FORFEIT"
    ? settlement ?? { principal: 0n, interest: 0n, walletId: pawn.receiveWalletId }
    : undefined));
  const walletIds = [...new Set(rows.flatMap((row) => row.walletId && !row.walletName ? [row.walletId] : []))];
  if (walletIds.length) {
    const wallets = await prisma.wallet.findMany({ where: { businessId, id: { in: walletIds } }, select: { id: true, name: true } });
    const names = new Map(wallets.map((wallet) => [wallet.id, wallet.name]));
    for (const row of rows) row.walletName ??= names.get(row.walletId ?? "") ?? null;
  }
  return {
    pawn: {
      txnNo: pawn.txnNo, customerName: pawn.customerName, itemName: pawn.itemName,
      currency: pawn.currency, branchName: pawn.branch.name,
    },
    rows, total, page, pageSize,
  };
}
