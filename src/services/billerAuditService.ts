import { prisma } from "@/lib/prisma";
import { dateRangeUtc, addDays } from "@/lib/dates";
import { billerDelta, reportRow, reportTotals, type KindSums } from "@/lib/billerAudit";

/** Biller balance audit + range report, read from the BillerTxn ledger.
 *  Every balance change already lands there with balanceAfter, actor and
 *  reference (txnNo), so the audit is a faithful read of that ledger. */

export interface AuditParams {
  businessId: string;
  branchWhere: object;
  from: string; // YYYY-MM-DD
  to: string;
  billerId?: string;
  kind?: string;
  q?: string;
  skip: number;
  take: number;
}

function rangeOf(from: string, to: string) {
  return { gte: dateRangeUtc(from).gte, lt: dateRangeUtc(addDays(to, 1)).gte };
}

async function kindSums(businessId: string, branchWhere: object, createdAt: object, billerId?: string) {
  const grouped = await prisma.billerTxn.groupBy({
    by: ["billerId", "kind"],
    where: { businessId, ...branchWhere, voidedAt: null, createdAt, ...(billerId ? { billerId } : {}) },
    _sum: { faceAmount: true, commission: true, cashAmount: true, profit: true },
    _count: true,
  });
  const byBiller = new Map<string, KindSums[]>();
  for (const g of grouped) {
    const list = byBiller.get(g.billerId) ?? [];
    list.push({
      kind: g.kind,
      face: g._sum.faceAmount ?? 0n,
      commission: g._sum.commission ?? 0n,
      cash: g._sum.cashAmount ?? 0n,
      profit: g._sum.profit ?? 0n,
      count: g._count,
    });
    byBiller.set(g.billerId, list);
  }
  return byBiller;
}

export async function billerBalanceReport(p: Omit<AuditParams, "kind" | "q" | "skip" | "take">) {
  const range = rangeOf(p.from, p.to);
  const [billers, before, inRange] = await Promise.all([
    prisma.biller.findMany({
      where: { businessId: p.businessId, deletedAt: null, ...(p.billerId ? { id: p.billerId } : {}) },
      select: { id: true, name: true, openingBalance: true, currentBalance: true },
      orderBy: { name: "asc" },
    }),
    kindSums(p.businessId, p.branchWhere, { lt: range.gte }, p.billerId),
    kindSums(p.businessId, p.branchWhere, range, p.billerId),
  ]);
  const rows = billers.map((b: (typeof billers)[number]) => reportRow(b, before.get(b.id) ?? [], inRange.get(b.id) ?? []));
  return { rows, totals: reportTotals(rows) };
}

export type BillerAuditRow = Awaited<ReturnType<typeof billerAuditList>>["rows"][number];

export async function billerAuditList(p: AuditParams) {
  const range = rangeOf(p.from, p.to);
  const q = p.q?.trim();
  const where = {
    businessId: p.businessId,
    ...p.branchWhere,
    createdAt: range,
    ...(p.billerId ? { billerId: p.billerId } : {}),
    ...(p.kind ? { kind: p.kind } : {}),
    ...(q
      ? {
          OR: [
            { txnNo: { contains: q, mode: "insensitive" as const } },
            { note: { contains: q, mode: "insensitive" as const } },
            { customerPhone: { contains: q } },
            { biller: { name: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };
  const [txns, total] = await Promise.all([
    prisma.billerTxn.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: p.skip,
      take: p.take,
      include: { biller: { select: { name: true } } },
    }),
    prisma.billerTxn.count({ where }),
  ]);

  const userIds = [...new Set(txns.flatMap((t: (typeof txns)[number]) => [t.createdById, t.voidedById]).filter(Boolean))] as string[];
  const walletIds = [...new Set(txns.map((t: (typeof txns)[number]) => t.walletId).filter(Boolean))] as string[];
  const [users, wallets] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    walletIds.length ? prisma.wallet.findMany({ where: { id: { in: walletIds } }, select: { id: true, name: true } }) : [],
  ]);
  const userName = new Map(users.map((u: (typeof users)[number]) => [u.id, u.name]));
  const walletName = new Map(wallets.map((w: (typeof wallets)[number]) => [w.id, w.name]));

  const rows = txns.map((t: (typeof txns)[number]) => {
    const delta = billerDelta(t);
    return {
      id: t.id,
      txnNo: t.txnNo,
      billerId: t.billerId,
      billerName: t.biller.name,
      kind: t.kind,
      faceAmount: t.faceAmount.toString(),
      cashAmount: t.cashAmount.toString(),
      commission: t.commission.toString(),
      profit: t.profit.toString(),
      delta: delta.toString(),
      balanceBefore: (t.balanceAfter - delta).toString(),
      balanceAfter: t.balanceAfter.toString(),
      walletName: t.walletId ? walletName.get(t.walletId) ?? null : null,
      customerPhone: t.customerPhone,
      note: t.note,
      actor: t.createdById ? userName.get(t.createdById) ?? null : null,
      createdAt: t.createdAt.toISOString(),
      voidedAt: t.voidedAt?.toISOString() ?? null,
      voidedBy: t.voidedById ? userName.get(t.voidedById) ?? null : null,
      voidReason: t.voidReason,
    };
  });
  return { rows, total };
}
