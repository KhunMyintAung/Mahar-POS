import { describe, expect, it } from "vitest";
import { autoCollectBlock } from "@/lib/repairHandBack";

const ok = { canHandBack: true, recordOnly: false, walletId: "w1" };
const job = (status: string, finalCost = "5000000", paidAmount = "1000000") => ({ status, finalCost, paidAmount });

describe("POS repair QR auto-collect", () => {
  it("collects a finished job with its charge set, into the till wallet", () => {
    expect(autoCollectBlock(job("DONE"), ok)).toBeNull();
    expect(autoCollectBlock(job("CANNOT_REPAIR", "0", "0"), ok)).toBeNull();
    expect(autoCollectBlock(job("DONE", "5000000", "5000000"), { ...ok, walletId: "" })).toBeNull();
    expect(autoCollectBlock(job("DONE"), { ...ok, recordOnly: true, walletId: "" })).toBeNull();
  });

  it("never auto-collects unfinished, unpriced, delivered or cancelled jobs", () => {
    expect(autoCollectBlock(job("IN_PROGRESS"), ok)).toBe("not-finished");
    expect(autoCollectBlock(job("RECEIVED"), ok)).toBe("not-finished");
    expect(autoCollectBlock(job("DONE", "0"), ok)).toBe("no-charge");
    expect(autoCollectBlock(job("DELIVERED"), ok)).toBe("already-delivered");
    expect(autoCollectBlock(job("CANCELLED"), ok)).toBe("cancelled");
  });

  it("needs permission and a wallet for an outstanding balance", () => {
    expect(autoCollectBlock(job("DONE"), { ...ok, canHandBack: false })).toBe("no-permission");
    expect(autoCollectBlock(job("DONE"), { ...ok, walletId: "" })).toBe("no-wallet");
  });
});
