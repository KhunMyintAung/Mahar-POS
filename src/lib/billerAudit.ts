/** Biller balance audit maths: how each movement changed the float, and the
 *  opening → closing report for a date range. Pure, so it can be tested. */

export interface BillerMovement {
  kind: string; // TOPUP | SALE | ADJUST
  faceAmount: bigint; // ADJUST carries its own sign
  commission: bigint;
  cashAmount: bigint;
  profit: bigint;
  voidedAt?: Date | string | null;
}

/** Signed change to the float balance from one movement. */
export function billerDelta(t: Pick<BillerMovement, "kind" | "faceAmount" | "commission">): bigint {
  if (t.kind === "TOPUP") return t.faceAmount;
  if (t.kind === "SALE") return -t.faceAmount + t.commission;
  return t.faceAmount; // ADJUST is stored signed
}

export interface BillerReportRow {
  billerId: string;
  name: string;
  opening: bigint;
  topups: bigint;
  sales: bigint;
  commission: bigint;
  adjustments: bigint;
  cashIn: bigint;
  cashOut: bigint;
  profit: bigint;
  count: number;
  closing: bigint;
  currentBalance: bigint;
}

export interface KindSums {
  kind: string;
  face: bigint;
  commission: bigint;
  cash: bigint;
  profit: bigint;
  count: number;
}

/** Opening balance at range start: the biller's opening float plus every
 *  non-voided movement before the range. */
export function openingFrom(openingBalance: bigint, before: KindSums[]): bigint {
  return before.reduce((sum, s) => sum + billerDelta({ kind: s.kind, faceAmount: s.face, commission: s.commission }), openingBalance);
}

export function reportRow(
  biller: { id: string; name: string; openingBalance: bigint; currentBalance: bigint },
  before: KindSums[],
  inRange: KindSums[],
): BillerReportRow {
  const pick = (k: string) => inRange.find((s) => s.kind === k);
  const opening = openingFrom(biller.openingBalance, before);
  const topups = pick("TOPUP")?.face ?? 0n;
  const sales = pick("SALE")?.face ?? 0n;
  const commission = pick("SALE")?.commission ?? 0n;
  const adjustments = pick("ADJUST")?.face ?? 0n;
  return {
    billerId: biller.id,
    name: biller.name,
    opening,
    topups,
    sales,
    commission,
    adjustments,
    cashIn: pick("SALE")?.cash ?? 0n,
    cashOut: pick("TOPUP")?.cash ?? 0n,
    profit: inRange.reduce((a, s) => a + s.profit, 0n),
    count: inRange.reduce((a, s) => a + s.count, 0),
    closing: opening + topups - sales + commission + adjustments,
    currentBalance: biller.currentBalance,
  };
}

export function reportTotals(rows: BillerReportRow[]): Omit<BillerReportRow, "billerId" | "name"> {
  const sum = (k: keyof Omit<BillerReportRow, "billerId" | "name" | "count">) =>
    rows.reduce((a, r) => a + r[k], 0n);
  return {
    opening: sum("opening"), topups: sum("topups"), sales: sum("sales"),
    commission: sum("commission"), adjustments: sum("adjustments"),
    cashIn: sum("cashIn"), cashOut: sum("cashOut"), profit: sum("profit"),
    count: rows.reduce((a, r) => a + r.count, 0),
    closing: sum("closing"), currentBalance: sum("currentBalance"),
  };
}

export const BILLER_KIND_LABEL_MM: Record<string, string> = {
  TOPUP: "လက်ကျန် ဖြည့်ခြင်း",
  SALE: "ရောင်းချခြင်း",
  ADJUST: "ပြင်ဆင်ခြင်း",
};
