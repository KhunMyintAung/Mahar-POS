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

/** Sale unless they picked Service. Closing the popup without an answer is Sale. */
export function purchaseLineChosen(answer: PurchaseLine | "" | null | undefined): PurchaseLine {
  return answer === "SERVICE" ? "SERVICE" : "SALE";
}
