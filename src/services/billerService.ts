import { Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { nextNumber } from "@/lib/sequence";
import { postLedger } from "./walletService";
import { recordBillProfitIncome } from "./incomeExpenseService";
import { assertDateOpen } from "./closeGuard";
import { businessNoon } from "@/lib/backdate";
import { channelForBillerType, channelOfSale, type SaleChannel } from "@/lib/billerChannel";
import { cardsTotal } from "@/lib/billerCards";
import { isPosLinkedTopup } from "@/lib/posTopup";

/** Top-up billers: the float a phone shop holds with each operator.
 *
 *  Two figures move on every trade and they are rarely equal. The float moves by the face
 *  value — the credit the operator actually gives or takes — and the drawer moves by the
 *  cash. An operator selling 100,000 of credit for 98,000 is the shop's entire margin on
 *  air-time, so both are recorded and the difference is stored as the profit rather than
 *  left to be re-derived by whoever writes the next report.
 */

export const BILLER_TYPES = ["TOPUP_CARD", "ELOAD"] as const;
export type BillerType = (typeof BILLER_TYPES)[number];

export const REFILL_MODES = ["BONUS", "DISCOUNT"] as const;
export type RefillMode = (typeof REFILL_MODES)[number];

export const BILLER_TXN_KINDS = ["TOPUP", "SALE", "ADJUST"] as const;
export type BillerTxnKind = (typeof BILLER_TXN_KINDS)[number];

/** How the float and the drawer move for each kind of movement.
 *
 *  TOPUP  — the shop buys credit: float up by the face value, cash out of a wallet.
 *  SALE   — the shop sells credit on: float down by the face value, cash into a wallet.
 *  ADJUST — a correction after counting against the operator's own statement. The float
 *           moves and nothing else does, because no money changed hands.
 */
export function floatDelta(kind: BillerTxnKind, faceAmount: bigint, commission = 0n): bigint {
  if (kind === "TOPUP") return faceAmount;
  // Some operators put a commission back into the balance on every sale.
  if (kind === "SALE") return -faceAmount + commission;
  return faceAmount; // ADJUST carries its own sign
}

/** The margin on a trade, from the shop's point of view.
 *
 *  Buying: whatever credit was received above what was paid. Selling: whatever cash was
 *  taken above the credit given away — usually nothing, and negative when a customer is
 *  given a discount, which is worth seeing rather than rounding away.
 */
export function txnProfit(kind: BillerTxnKind, faceAmount: bigint, cashAmount: bigint, commission = 0n): bigint {
  if (kind === "TOPUP") return faceAmount - cashAmount;
  if (kind === "SALE") return cashAmount - faceAmount + commission;
  return 0n;
}

export async function createBiller(
  tx: Tx,
  opts: {
    businessId: string;
    userId: string;
    branchId?: string;
    name: string;
    type: BillerType;
    openingBalance: bigint;
    notes?: string;
    sellPercent?: number;
    refillPercent?: number;
    refillMode?: RefillMode;
    logoUrl?: string | null;
    color?: string | null;
  }
) {
  const name = opts.name.trim();
  if (!name) throw new ApiError(422, "A biller needs a name");

  const clash = await tx.biller.findFirst({
    where: { businessId: opts.businessId, name, deletedAt: null },
    select: { id: true },
  });
  if (clash) throw new ApiError(409, `There is already a biller called ${name}`);

  const biller = await tx.biller.create({
    data: {
      businessId: opts.businessId,
      branchId: opts.branchId,
      name,
      type: opts.type,
      openingBalance: opts.openingBalance,
      currentBalance: opts.openingBalance,
      notes: opts.notes,
      sellPercent: opts.sellPercent ?? 0,
      refillPercent: opts.refillPercent ?? 0,
      refillMode: opts.refillMode ?? "DISCOUNT",
      logoUrl: opts.logoUrl ?? null,
      color: opts.color ?? null,
    },
  });

  await audit(tx, {
    businessId: opts.businessId,
    userId: opts.userId,
    branchId: opts.branchId,
    action: "CREATE",
    module: "biller",
    resourceType: "Biller",
    resourceId: biller.id,
    after: { name: biller.name, type: biller.type, opening: biller.openingBalance.toString() },
  });
  return biller;
}

/** Record a movement of a float, and the cash that went with it.
 *
 *  The float balance is not guarded against going negative. An operator that lets a shop
 *  sell before it has paid leaves the float below zero until settlement, and refusing to
 *  record that would only mean the shop's books stop matching the operator's.
 */
export async function recordBillerTxn(
  tx: Tx,
  opts: {
    businessId: string;
    userId: string;
    branchId?: string;
    billerId: string;
    kind: BillerTxnKind;
    faceAmount: bigint;
    cashAmount: bigint;
    /** Sales only: what the operator puts back into the balance. */
    commission?: bigint;
    walletId?: string;
    customerPhone?: string;
    note?: string;
    /** An earlier business day the trade is entered for (the caller checks who may). */
    date?: string;
    /** Sales only: Eload or a top-up card. Left out, the biller's own type is used. */
    channel?: SaleChannel;
    /** Top-up cards tapped on the till: face value in kyat to how many. */
    cards?: Record<string, number>;
    /** The POS sale already put this cash in the wallet. Do not post it, or Bill Profit, again. */
    postedWithSale?: boolean;
  }
) {
  const biller = await tx.biller.findFirst({
    where: { id: opts.billerId, businessId: opts.businessId, deletedAt: null },
  });
  if (!biller) throw new ApiError(404, "Biller not found");
  if (!biller.active) throw new ApiError(422, `${biller.name} is switched off`);

  // A biller is one type only: an Eload biller cannot record a TOPUP-card sale or the
  // other way round, or the Eload/TOPUP report split stops meaning anything.
  const fixedChannel = channelForBillerType(biller.type);
  if (opts.kind === "SALE" && opts.channel && fixedChannel && opts.channel !== fixedChannel) {
    const mine = fixedChannel === "ELOAD" ? "Eload" : "TOPUP";
    const other = opts.channel === "ELOAD" ? "Eload" : "TOPUP";
    throw new ApiError(422, `${biller.name} က ${mine} အမျိုးအစားဖြစ်လို့ ${other} အဖြစ် မှတ်လို့မရပါ`);
  }

  if (opts.kind !== "ADJUST" && opts.faceAmount <= 0n) {
    throw new ApiError(422, "Amount must be greater than zero");
  }
  if (opts.cashAmount < 0n) throw new ApiError(422, "Cash cannot be negative");
  if (opts.kind !== "ADJUST" && opts.cashAmount > 0n && !opts.walletId) {
    throw new ApiError(422, "Choose the wallet the cash moved through");
  }
  if (opts.kind === "ADJUST" && opts.faceAmount === 0n) {
    throw new ApiError(422, "An adjustment of zero changes nothing");
  }

  const commission = opts.kind === "SALE" ? opts.commission ?? 0n : 0n;
  if (commission < 0n || (commission > 0n && commission > opts.faceAmount))
    throw new ApiError(422, "Commission must be between zero and the amount sold");
  const at = opts.date ? businessNoon(opts.date) : undefined;
  const branchId = opts.branchId ?? biller.branchId;
  if (opts.date && branchId) await assertDateOpen(tx, branchId, opts.date);
  const delta = floatDelta(opts.kind, opts.faceAmount, commission);
  const balanceAfter = biller.currentBalance + delta;
  const profit = txnProfit(opts.kind, opts.faceAmount, opts.cashAmount, commission);

  await tx.biller.update({
    where: { id: biller.id },
    data: { currentBalance: balanceAfter },
  });

  const txnNo = await nextNumber(tx, opts.businessId, "BILLER");
  const storedFace = opts.kind === "ADJUST" ? delta : opts.faceAmount;
  const cardJson = opts.cards && opts.kind !== "ADJUST" && biller.type === "TOPUP_CARD" && cardsTotal(opts.cards) * 100n === storedFace
    ? JSON.stringify(opts.cards)
    : undefined;
  const record = await tx.billerTxn.create({
    data: {
      txnNo,
      businessId: opts.businessId,
      branchId: opts.branchId ?? biller.branchId,
      billerId: biller.id,
      kind: opts.kind,
      faceAmount: storedFace,
      commission,
      cashAmount: opts.cashAmount,
      profit,
      walletId: opts.walletId,
      balanceAfter,
      customerPhone: opts.customerPhone,
      note: opts.note,
      channel: opts.kind === "SALE" ? channelOfSale(opts.channel, biller.type) : null,
      cards: cardJson,
      createdById: opts.userId,
      ...(at ? { createdAt: at } : {}),
    },
  });

  // Buying credit takes money out of the drawer; selling it puts money in. An adjustment
  // is a correction to the float alone and never touches a wallet. A till sale already
  // posted this cash with the POS sale, so the float moves and the wallet does not.
  if (!opts.postedWithSale && opts.kind !== "ADJUST" && opts.cashAmount > 0n && opts.walletId) {
    await postLedger(tx, {
      businessId: opts.businessId,
      walletId: opts.walletId,
      direction: opts.kind === "TOPUP" ? "CREDIT" : "DEBIT",
      amount: opts.cashAmount,
      refType: opts.kind === "TOPUP" ? "BILLER_TOPUP" : "BILLER_SALE",
      refId: record.id,
      description: `${txnNo} ${biller.name} ${opts.kind === "TOPUP" ? "float top-up" : "top-up sale"}`,
      createdById: opts.userId,
      createdAt: at,
    });
  }

  // The profit on a sale goes into Income as Bill Profit (Other income) by itself.
  // A till sale's cash is already the POS sale, so that profit is not entered again.
  if (!opts.postedWithSale && opts.kind === "SALE" && profit > 0n) await recordBillProfitIncome(tx, { businessId: opts.businessId, userId: opts.userId, billerTxnId: record.id });

  await audit(tx, {
    businessId: opts.businessId,
    userId: opts.userId,
    branchId: opts.branchId ?? biller.branchId ?? undefined,
    action: opts.kind,
    module: "biller",
    resourceType: "BillerTxn",
    resourceId: record.id,
    after: {
      txnNo,
      biller: biller.name,
      face: record.faceAmount.toString(),
      cash: record.cashAmount.toString(),
      profit: profit.toString(),
      balanceAfter: balanceAfter.toString(),
    },
  });

  return record;
}

/** Undo a movement entered by mistake: the float goes back by what it moved, the cash goes
 *  back to the wallet it came from, and the record stays listed as voided so the trail is
 *  complete. Later movements keep their "float after" figures as they were at the time.
 */
export async function voidBillerTxn(
  tx: Tx,
  opts: { businessId: string; userId: string; txnId: string; reason: string; /** Set when the POS sale that took the cash is being cancelled. */ withSale?: boolean }
) {
  const record = await tx.billerTxn.findFirst({
    where: { id: opts.txnId, businessId: opts.businessId },
    include: { biller: true },
  });
  if (!record) throw new ApiError(404, "Movement not found");
  if (record.voidedAt) throw new ApiError(422, `${record.txnNo} is already voided`);
  if (record.biller.deletedAt) throw new ApiError(422, "This biller has been deleted, so its movements can no longer be voided");
  const linkedToSale = isPosLinkedTopup(record.note);
  if (linkedToSale && !opts.withSale) throw new ApiError(422, "This top-up was sold on the till. Cancel that POS sale.");

  const kind = record.kind as BillerTxnKind;
  // faceAmount is stored signed for an adjustment, so it is the delta itself.
  const delta = kind === "ADJUST" ? record.faceAmount : floatDelta(kind, record.faceAmount, record.commission);
  await tx.biller.update({
    where: { id: record.billerId },
    data: { currentBalance: { decrement: delta } },
  });

  // The till wallet movement belongs to the POS sale. Undoing the float does not take the cash out twice.
  if (!linkedToSale && kind !== "ADJUST" && record.cashAmount > 0n && record.walletId) {
    await postLedger(tx, {
      businessId: opts.businessId,
      walletId: record.walletId,
      direction: kind === "TOPUP" ? "DEBIT" : "CREDIT",
      amount: record.cashAmount,
      refType: "REVERSAL",
      refId: record.id,
      description: `Void ${record.txnNo} ${record.biller.name}`,
      createdById: opts.userId,
      allowNegative: true,
    });
  }

  // Its expense record (a float purchase) or Bill Profit income (a sale) goes with it.
  // Neither moved money of its own, so there is nothing else to put back.
  await tx.incomeExpense.updateMany({ where: { businessId: opts.businessId, billerTxnId: record.id, status: "COMPLETED" }, data: { status: "REVERSED" } });

  const voided = await tx.billerTxn.update({
    where: { id: record.id },
    data: { voidedAt: new Date(), voidedById: opts.userId, voidReason: opts.reason },
  });

  await audit(tx, {
    businessId: opts.businessId,
    userId: opts.userId,
    branchId: record.branchId ?? undefined,
    action: "VOID",
    module: "biller",
    resourceType: "BillerTxn",
    resourceId: record.id,
    after: { txnNo: record.txnNo, reason: opts.reason },
  });
  return voided;
}
