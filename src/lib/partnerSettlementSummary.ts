export interface PartnerCharge {
  deliveredAt: string;
  amount: bigint;
}

export interface PartnerPayment {
  paidAt: string;
  amount: string;
  wallet: string;
}

/** Charge on handback and record cash on the actual settlement date. */
export function partnerSettlementSummary(
  charges: PartnerCharge[],
  payments: PartnerPayment[],
  period: { gte: Date; lt: Date },
) {
  let opening = 0n;
  let billed = 0n;
  let received = 0n;
  const byWallet = new Map<string, bigint>();
  for (const charge of charges) {
    const at = new Date(charge.deliveredAt);
    if (at < period.gte) opening += charge.amount;
    else if (at < period.lt) billed += charge.amount;
  }
  for (const payment of payments) {
    const amount = BigInt(payment.amount);
    const at = new Date(payment.paidAt);
    if (at < period.gte) opening -= amount;
    else if (at < period.lt) {
      received += amount;
      byWallet.set(payment.wallet, (byWallet.get(payment.wallet) ?? 0n) + amount);
    }
  }
  return { opening, billed, received, closing: opening + billed - received, byWallet };
}
