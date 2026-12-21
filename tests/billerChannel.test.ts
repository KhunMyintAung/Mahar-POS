import { beforeEach, describe, expect, it, vi } from "vitest";
import { channelOfSale, channelSales, shownTopupSales } from "@/lib/billerChannel";

vi.mock("@/lib/sequence", () => ({ nextNumber: vi.fn(async () => "B-1") }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/services/walletService", () => ({ postLedger: vi.fn() }));
vi.mock("@/services/incomeExpenseService", () => ({ recordBillProfitIncome: vi.fn() }));
vi.mock("@/services/closeGuard", () => ({ assertDateOpen: vi.fn() }));

import { recordBillerTxn } from "@/services/billerService";
import { postLedger } from "@/services/walletService";
import { recordBillProfitIncome } from "@/services/incomeExpenseService";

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

  it("refuses a sale channel that is not the biller's own type", async () => {
    const tx = txFor("ELOAD");
    await expect(recordBillerTxn(tx as never, { ...sale, channel: "TOPUP" })).rejects.toThrow("Eload အမျိုးအစား");
    expect(tx.billerTxn.create).not.toHaveBeenCalled();
    const card = txFor("TOPUP_CARD");
    await expect(recordBillerTxn(card as never, { ...sale, channel: "ELOAD" })).rejects.toThrow("TOPUP အမျိုးအစား");
  });

  it("stores the biller's own type on the sale", async () => {
    const tx = txFor("TOPUP_CARD");
    await recordBillerTxn(tx as never, { ...sale, channel: "TOPUP" });
    expect(tx.billerTxn.create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "SALE", channel: "TOPUP" }) });
  });

  it("uses the biller's own type when a sale names none", async () => {
    const tx = txFor("ELOAD");
    await recordBillerTxn(tx as never, sale);
    expect(tx.billerTxn.create).toHaveBeenCalledWith({ data: expect.objectContaining({ channel: "ELOAD" }) });
  });

  it("does not post the wallet again when the till sale already took the cash", async () => {
    const tx = txFor("TOPUP_CARD");
    await recordBillerTxn(tx as never, {
      ...sale, channel: "TOPUP", faceAmount: 100_000n, cashAmount: 100_000n, commission: 2_000n,
      postedWithSale: true, note: "pos-sale:sale-1", cards: { "1000": 1 },
    });
    expect(postLedger).not.toHaveBeenCalled();
    expect(recordBillProfitIncome).not.toHaveBeenCalled();
    expect(tx.billerTxn.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ channel: "TOPUP", cashAmount: 100_000n, cards: "{\"1000\":1}", note: "pos-sale:sale-1" }),
    });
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
