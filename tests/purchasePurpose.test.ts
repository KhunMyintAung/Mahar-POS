import { describe, expect, it } from "vitest";
import { purchaseLineChosen, purchasePurposeAsk } from "@/lib/purchasePurpose";

describe("what a purchase was bought for", () => {
  it("does not ask a mini mart, and records Sale", () => {
    expect(purchasePurposeAsk({ category: "MINI_MART", phoneShop: false })).toBe("hidden");
    expect(purchaseLineChosen(undefined)).toBe("SALE");
    expect(purchaseLineChosen("")).toBe("SALE");
  });

  it("asks a phone shop in a popup, and an unanswered popup is Sale", () => {
    expect(purchasePurposeAsk({ category: "MOBILE_SHOP", phoneShop: true })).toBe("popup");
    expect(purchasePurposeAsk({ category: "ALL_IN_ONE", phoneShop: true })).toBe("popup");
    expect(purchaseLineChosen(null)).toBe("SALE");
    expect(purchaseLineChosen("SERVICE")).toBe("SERVICE");
  });

  it("leaves the choice on the form for a shop that is neither", () => {
    expect(purchasePurposeAsk({ category: "CUSTOM", phoneShop: false })).toBe("inline");
    expect(purchasePurposeAsk({ category: "PERSONAL", phoneShop: false })).toBe("inline");
  });
});
