/** Eload sends credit to a number. TOPUP is a top-up card. A sale stores one of these;
 *  a sale from before the choice existed is read from the biller it was made on. */

export const SALE_CHANNELS = ["ELOAD", "TOPUP"] as const;
export type SaleChannel = (typeof SALE_CHANNELS)[number];

export function isSaleChannel(value: string | null | undefined): value is SaleChannel {
  return value === "ELOAD" || value === "TOPUP";
}

/** The one sale channel a biller of this type may use. Null when the type is unknown. */
export function channelForBillerType(billerType?: string | null): SaleChannel | null {
  if (billerType === "ELOAD") return "ELOAD";
  if (billerType === "TOPUP_CARD") return "TOPUP";
  return null;
}

/** The type a sale counts as. The stored choice wins; otherwise the biller's own type. */
export function channelOfSale(channel: string | null | undefined, billerType?: string | null): SaleChannel | null {
  if (isSaleChannel(channel)) return channel;
  if (billerType === "ELOAD") return "ELOAD";
  if (billerType === "TOPUP_CARD") return "TOPUP";
  return null;
}

export interface ChannelSale {
  kind: string;
  cashAmount: bigint;
  channel?: string | null;
  billerType?: string | null;
}

/** Cash taken on sales, split by type. Float purchases are not sales. */
export function channelSales(rows: readonly ChannelSale[]): { eload: bigint; topup: bigint; all: bigint } {
  let eload = 0n;
  let topup = 0n;
  for (const row of rows) {
    if (row.kind !== "SALE") continue;
    const channel = channelOfSale(row.channel, row.billerType);
    if (channel === "ELOAD") eload += row.cashAmount;
    else if (channel === "TOPUP") topup += row.cashAmount;
  }
  return { eload, topup, all: eload + topup };
}

/** Which of the two totals a report filter leaves on screen. All keeps both. */
export function shownTopupSales<T>(filter: "ALL" | "ELOAD" | "TOPUP", sales: { eload: T; topup: T }): { eload: T | null; topup: T | null } {
  return {
    eload: filter === "TOPUP" ? null : sales.eload,
    topup: filter === "ELOAD" ? null : sales.topup,
  };
}
