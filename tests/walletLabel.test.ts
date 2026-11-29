import { describe, expect, it } from "vitest";
import { walletSubtitle } from "@/lib/walletLabel";

describe("wallet subtitle", () => {
  it("does not repeat cash, the code and the currency", () => {
    expect(walletSubtitle({ code: "MMK-CASH", type: "CASH", currency: "MMK", typeLabel: "Cash" })).toBe("Cash");
  });

  it("keeps a code that is not just the currency and type", () => {
    expect(walletSubtitle({ code: "KBZ", type: "MOBILE", currency: "MMK", typeLabel: "Mobile money" })).toBe("Mobile money · KBZ");
  });
});
