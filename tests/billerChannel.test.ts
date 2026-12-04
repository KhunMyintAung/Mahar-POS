import { beforeEach, describe, expect, it, vi } from "vitest";
import { channelOfSale, channelSales, shownTopupSales } from "@/lib/billerChannel";

vi.mock("@/lib/sequence", () => ({ nextNumber: vi.fn(async () => "B-1") }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/services/walletService", () => ({ postLedger: vi.fn() }));
vi.mock("@/services/incomeExpenseService", () => ({ recordBillProfitIncome: vi.fn() }));
vi.mock("@/services/closeGuard", () => ({ assertDateOpen: vi.fn() }));

import { recordBillerTxn } from "@/services/billerService";

function txFor(type: string) {
  return {
    biller: {
      findFirst: vi.fn(async () => ({ id: "b1", name: "MPT", type, active: true, currentBalance: 0n, branchId: "br" })),
      update: vi.fn(),
    },
    billerTxn: { create: vi.fn(async () => ({ id: "t1", faceAmount: 1000n, cashAmount: 1000n })) },
  };
}

const sale = {
  businessId: "s",
  userId: "u",
  billerId: "b1",
  kind: "SALE" as const,
  faceAmount: 1000n,
  cashAmount: 1000n,
  walletId: "w",
};

describe("choosing a top-up type", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores the type chosen on the sale", async () => {
    const tx = txFor("TOPUP_CARD");
    await recordBillerTxn(tx as never, { ...sale, channel: "ELOAD" });
    expect(tx.billerTxn.create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "SALE", channel: "ELOAD" }) });
  });

  it("uses the biller's own type when a sale names none", async () => {
    const tx = txFor("ELOAD");
    await recordBillerTxn(tx as never, sale);
    expect(tx.billerTxn.create).toHaveBeenCalledWith({ data: expect.objectContaining({ channel: "ELOAD" }) });
  });

  it("leaves a float purchase untyped", async () => {
    const tx = txFor("ELOAD");
    await recordBillerTxn(tx as never, { ...sale, kind: "TOPUP", channel: "ELOAD" });
    expect(tx.billerTxn.create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "TOPUP", channel: null }) });
  });
});

describe("daily top-up totals", () => {
  const rows = [
    { kind: "SALE", cashAmount: 5000n, channel: "ELOAD" },
    { kind: "SALE", cashAmount: 3000n, channel: "TOPUP" },
    { kind: "SALE", cashAmount: 1000n, channel: null, billerType: "ELOAD" },
    { kind: "SALE", cashAmount: 400n, channel: null, billerType: "TOPUP_CARD" },
    { kind: "TOPUP", cashAmount: 9000n, channel: "ELOAD" },
  ];

  it("reads an older sale from the biller it was made on", () => {
    expect(channelOfSale(null, "ELOAD")).toBe("ELOAD");
    expect(channelOfSale(null, "TOPUP_CARD")).toBe("TOPUP");
    expect(channelOfSale("TOPUP", "ELOAD")).toBe("TOPUP");
  });

  it("keeps each type's sales apart and both of them in All", () => {
    expect(channelSales(rows)).toEqual({ eload: 6000n, topup: 3400n, all: 9400n });
  });

  it("filters the report down to one type", () => {
    const totals = channelSales(rows);
    expect(shownTopupSales("ALL", totals)).toEqual({ eload: 6000n, topup: 3400n });
    expect(shownTopupSales("ELOAD", totals)).toEqual({ eload: 6000n, topup: null });
    expect(shownTopupSales("TOPUP", totals)).toEqual({ eload: null, topup: 3400n });
  });
});
