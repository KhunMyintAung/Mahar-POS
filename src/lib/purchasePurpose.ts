/** What a purchase was bought for. Sale is goods for the shelf (Daily Sale Expense).
 *  Service is repair parts (Daily Service Expense). */

export type PurchaseLine = "SALE" | "SERVICE";

/** Where the question is asked. A mini mart has no repair side, so it is not asked and
 *  the purchase is Sale. A phone shop is asked on the next step, in a popup. Any other
 *  shop keeps the choice on the purchase form. The shop's stored category is only read. */
export function purchasePurposeAsk(shop: { category?: string | null; phoneShop: boolean }): "hidden" | "popup" | "inline" {
  if (shop.category === "MINI_MART") return "hidden";
  if (shop.phoneShop) return "popup";
  return "inline";
}

/** A supplier's usual side: SALE (goods to sell) or SERVICE (repair parts). Set once on
 *  the supplier; purchases from them default to it, so nobody is asked each time. */
export type SupplierType = PurchaseLine;

/** Null when the supplier has no type set yet — then the buyer must be asked. */
export function supplierTypeOf(value: string | null | undefined): SupplierType | null {
  return value === "SERVICE" ? "SERVICE" : value === "SALE" ? "SALE" : null;
}

/** The purchase side: an explicit choice wins, else the supplier's type.
 *  Null means neither is known and Sale-or-Service must be asked. */
export function purchaseLineDefault(
  explicit: PurchaseLine | "" | null | undefined,
  supplierType: string | null | undefined,
): PurchaseLine | null {
  if (explicit === "SERVICE" || explicit === "SALE") return explicit;
  return supplierTypeOf(supplierType);
}

/** Sale unless they picked Service. Closing the popup without an answer is Sale. */
export function purchaseLineChosen(answer: PurchaseLine | "" | null | undefined): PurchaseLine {
  return answer === "SERVICE" ? "SERVICE" : "SALE";
}
