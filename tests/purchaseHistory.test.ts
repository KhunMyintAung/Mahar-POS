import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tx } from "@/lib/prisma";

const moveStock = vi.fn();
const tracked = vi.hoisted(() => ({ on: false }));

vi.mock("@/services/stockService", () => ({ moveStock: (...args: unknown[]) => moveStock(...args) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/sequence", () => ({ nextNumber: vi.fn().mockResolvedValue("PUR-000010") }));
vi.mock("@/services/closeGuard", () => ({ assertDateOpen: vi.fn() }));
vi.mock("@/services/walletService", () => ({ postLedger: vi.fn(), reverseLedgerEntries: vi.fn() }));
vi.mock("@/services/serialService", () => ({
  trackedItemIds: vi.fn(async () => (tracked.on ? new Set(["i1"]) : new Set<string>())),
  cleanImeis: (raw?: string[]) => (raw ?? []).map((r) => r.replace(/\s+/g, "").toUpperCase()).filter(Boolean),
  receiveSerials: vi.fn(),
  releaseSaleSerials: vi.fn(),
  removePurchaseSerials: vi.fn(),
  removeTradeInSerials: vi.fn(),
  sellSerials: vi.fn(),
  serialsCost: vi.fn(),
}));

import { createPurchase } from "@/services/posService";
import { todayBusinessDate } from "@/lib/dates";
import { receiveSerials } from "@/services/serialService";

function fakeTx(uncounted: { name: string } | null = null) {
  return {
    branch: { findFirst: vi.fn().mockResolvedValue({ id: "br" }) },
    contact: { findFirst: vi.fn().mockResolvedValue({ id: "sup" }) },
    item: {
      findFirst: vi.fn().mockResolvedValue(uncounted),
      findUnique: vi.fn().mockResolvedValue({ costPrice: 100000n }),
      update: vi.fn(),
    },
    purchase: { create: vi.fn().mockResolvedValue({ id: "p1", txnNo: "PUR-000010" }) },
    purchaseLine: { create: vi.fn() },
    stockLevel: { aggregate: vi.fn().mockResolvedValue({ _sum: { quantity: 4 } }) },
  };
}

const base = {
  businessId: "b", branchId: "br", userId: "u", date: "2026-11-02", supplierId: "sup",
  discount: 0n, walletId: "w",
};

describe("a purchase writes the ledger and the price history", () => {
  beforeEach(() => {
    moveStock.mockReset();
    tracked.on = false;
  });

  it("logs stock in and one price row per line", async () => {
    const tx = fakeTx();
    const lines = [
      { itemId: "i1", quantity: 10, unitPrice: 150000n },
      { itemId: "i1", quantity: 2, unitPrice: 180000n },
    ];
    await createPurchase(tx as unknown as Tx, { ...base, lines, paidAmount: 10n * 150000n + 2n * 180000n });

    // Entered today, recorded today — the caller's 2026-11-02 never lands.
    expect(tx.purchase.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ date: todayBusinessDate() }),
    }));
    expect(moveStock).toHaveBeenCalledTimes(2);
    expect(moveStock.mock.calls[0][1]).toMatchObject({
      itemId: "i1", branchId: "br", type: "PURCHASE", quantity: 10, refType: "PURCHASE", refId: "p1", createdById: "u",
    });
    expect(moveStock.mock.calls[1][1]).toMatchObject({ type: "PURCHASE", quantity: 2, refId: "p1" });
    expect(tx.purchaseLine.create).toHaveBeenNthCalledWith(1, {
      data: { purchaseId: "p1", itemId: "i1", quantity: 10, unitCost: 150000n, lineTotal: 1500000n },
    });
    expect(tx.purchaseLine.create).toHaveBeenNthCalledWith(2, {
      data: { purchaseId: "p1", itemId: "i1", quantity: 2, unitCost: 180000n, lineTotal: 360000n },
    });
  });

  it("keeps the price row for a trade-in phone and waits to put it on the shelf", async () => {
    tracked.on = true;
    const tx = fakeTx();
    await createPurchase(tx as unknown as Tx, {
      ...base, tradeIn: true, paidAmount: 150000n,
      lines: [{ itemId: "i1", quantity: 1, unitPrice: 150000n, imeis: ["356990112200031"] }],
    });
    expect(tx.purchaseLine.create).toHaveBeenCalledWith({
      data: { purchaseId: "p1", itemId: "i1", quantity: 1, unitCost: 150000n, lineTotal: 150000n },
    });
    expect(moveStock).not.toHaveBeenCalled();
    expect(receiveSerials).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: "QC", cost: 150000n, purchaseId: "p1" }));
  });

  it("does not log stock or a price for an item that is not counted", async () => {
    const tx = fakeTx({ name: "Delivery fee" });
    await expect(createPurchase(tx as unknown as Tx, {
      ...base, paidAmount: 100n, lines: [{ itemId: "i1", quantity: 1, unitPrice: 100n }],
    })).rejects.toThrow(/unlimited/);
    expect(moveStock).not.toHaveBeenCalled();
    expect(tx.purchaseLine.create).not.toHaveBeenCalled();
  });
});
