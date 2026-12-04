/** Physical top-up cards on the POS sale screen.
 *
 *  E-load sends credit to a phone number and stays on Top-up Billers. A top-up card is a
 *  thing on the counter, so the till lists it with the other goods. The biller type decides:
 *  TOPUP_CARD is a card, ELOAD is not. */

export const POS_TOPUP_CATEGORY = "Top-up card";

export interface PosBiller {
  id: string;
  name: string;
  type: string;
  active: boolean;
  /** Percent the operator puts back into the float on a sale. */
  sellPercent: number;
}

export interface PosTopupCard {
  /** Stable cart id: one tile per biller and face value. */
  id: string;
  billerId: string;
  billerName: string;
  /** Face value in kyat, as the shop's card buttons store it. */
  amount: number;
  sellPercent: number;
  /** Cards counted on hand. Null when this face value has never been counted. */
  onHand: number | null;
}

export function posTopupCards(
  billers: readonly PosBiller[],
  amounts: readonly number[],
  onHand?: Record<string, Record<string, number>> | null,
): PosTopupCard[] {
  const faces = [...new Set(amounts.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  const cards: PosTopupCard[] = [];
  for (const biller of billers) {
    if (!biller.active || biller.type !== "TOPUP_CARD") continue;
    for (const amount of faces) {
      const held = onHand?.[biller.id]?.[String(amount)];
      cards.push({
        id: `topup:${biller.id}:${amount}`,
        billerId: biller.id,
        billerName: biller.name,
        amount,
        sellPercent: biller.sellPercent,
        onHand: held === undefined ? null : held,
      });
    }
  }
  return cards.sort((a, b) => a.billerName.localeCompare(b.billerName) || a.amount - b.amount);
}

export interface PosTopupLine {
  billerId: string;
  billerName: string;
  amount: number;
  quantity: number;
  sellPercent: number;
}

export interface PosTopupGroup {
  billerId: string;
  billerName: string;
  /** Face value in kyat, the sum of the cards. */
  face: number;
  /** Operator commission in kyat, from the biller's sell percent. */
  commission: number;
  /** Card counts keyed by face value, as the biller sale stores them. */
  cards: Record<string, number>;
}

/** Written on the biller sale when the cash was already taken by a POS sale. */
export const POS_SALE_NOTE_PREFIX = "pos-sale:";

export function posSaleNote(saleId: string): string {
  return `${POS_SALE_NOTE_PREFIX}${saleId}`;
}

/** A top-up card rung up on the till. Its cash is the POS sale; this row is the float and the count. */
export function isPosLinkedTopup(note: string | null | undefined): boolean {
  return typeof note === "string" && note.startsWith(POS_SALE_NOTE_PREFIX);
}

/** Top-up income adds a biller sale only when the till has not already recorded that cash. */
export function includeBillerInTopupIncome(note: string | null | undefined): boolean {
  return !isPosLinkedTopup(note);
}

/** E-load is not a till line. A top-up card is. */
export function canSellOnTill(billerType: string): boolean {
  return billerType === "TOPUP_CARD";
}

/** The name Sale History shows for one card. */
export function topupSaleName(billerName: string, amountKyat: number): string {
  return `${billerName} ${amountKyat.toLocaleString("en-US")}`;
}

export interface HistoryLine {
  kind: "goods" | "topup" | "eload";
  name: string;
}

/** Sale History lists goods and top-up cards. E-load stays on Top-up Billers. */
export function saleHistoryLines<T extends HistoryLine>(lines: readonly T[]): T[] {
  return lines.filter((line) => line.kind !== "eload");
}

/** One wallet receipt and one income figure. The channel split still sees the card cash. */
export function tillCardPosting(cash: bigint): {
  walletIn: bigint;
  billerWalletIn: bigint;
  salesIncome: bigint;
  topupIncome: bigint;
  channelCash: bigint;
} {
  return { walletIn: cash, billerWalletIn: 0n, salesIncome: cash, topupIncome: 0n, channelCash: cash };
}

/** One biller sale per operator, with every card of that operator in it. */
export function posTopupGroups(lines: readonly PosTopupLine[]): PosTopupGroup[] {
  const by = new Map<string, { billerId: string; billerName: string; face: number; sellPercent: number; cards: Record<string, number> }>();
  for (const line of lines) {
    if (line.quantity <= 0 || line.amount <= 0) continue;
    const row = by.get(line.billerId) ?? {
      billerId: line.billerId,
      billerName: line.billerName,
      face: 0,
      sellPercent: line.sellPercent,
      cards: {},
    };
    const key = String(line.amount);
    row.cards[key] = (row.cards[key] ?? 0) + line.quantity;
    row.face += line.amount * line.quantity;
    by.set(line.billerId, row);
  }
  return [...by.values()].map((row) => ({
    billerId: row.billerId,
    billerName: row.billerName,
    face: row.face,
    cards: row.cards,
    commission: Math.max(0, Math.round(row.face * row.sellPercent / 100)),
  }));
}
