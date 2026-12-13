import { prisma } from "./prisma";

export interface CreditPurchase {
  txnNo: string;
  date: string;
  total: bigint;
  /** Paid when the purchase was made. Later payments sit on the payable, not here. */
  paidAtPurchase: bigint;
  items: { name: string; quantity: number }[];
}

/** The purchase a payable was opened for, so the statement can show that bill once
 *  instead of the payable number beside the purchase number. */
export async function purchasesForPayables(payableIds: string[]): Promise<Map<string, CreditPurchase>> {
  if (!payableIds.length) return new Map();
  const purchases = await prisma.purchase.findMany({
    where: { payableId: { in: payableIds }, deletedAt: null, status: { not: "CANCELLED" } },
    select: {
      payableId: true, txnNo: true, date: true, total: true, paidAmount: true,
      lines: { select: { quantity: true, item: { select: { name: true } } } },
    },
  });
  return new Map(purchases.filter((p) => p.payableId).map((p) => [p.payableId!, {
    txnNo: p.txnNo,
    date: p.date,
    total: p.total,
    paidAtPurchase: p.paidAmount,
    items: p.lines.map((l) => ({ name: l.item.name, quantity: l.quantity })),
  }]));
}
