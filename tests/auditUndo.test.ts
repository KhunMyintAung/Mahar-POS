import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tx } from "@/lib/prisma";

const moveStock = vi.fn();
const audit = vi.fn();
vi.mock("@/services/stockService", () => ({ moveStock: (...a: unknown[]) => moveStock(...a) }));
vi.mock("@/services/posService", () => ({ cancelSaleOrPurchase: vi.fn() }));
vi.mock("@/services/incomeExpenseService", () => ({ reverseIncomeExpense: vi.fn() }));
vi.mock("@/services/walletService", () => ({ postLedger: vi.fn(), reverseLedgerEntries: vi.fn(), reverseTransfer: vi.fn() }));
vi.mock("@/services/stockCountService", () => ({ cancelStockCount: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...a) }));

import { undoOffer } from "@/lib/auditUndoOffer";
import { undoAuditEntry } from "@/services/auditUndoService";

const log = {
  id: "log1", action: "COMPLETE", module: "stock", resourceType: "StockCount", resourceId: "c1",
  before: null, after: "{}", reason: null, branchId: "br", createdAt: new Date(), businessId: "b",
};

describe("who can undo what", () => {
  it("lets a finished stock count and an item import be undone", () => {
    expect(undoOffer({ action: "COMPLETE", module: "stock", resourceType: "StockCount" }).can).toBe(true);
    expect(undoOffer({ action: "IMPORT", module: "item", resourceType: "Item" }).can).toBe(true);
    expect(undoOffer({ action: "CREATE", module: "sale", resourceType: "Sale" }).can).toBe(true);
    expect(undoOffer({ action: "ADJUST", module: "wallet", resourceType: "Wallet" }).can).toBe(true);
  });

  it("says why an action cannot be undone", () => {
    expect(undoOffer({ action: "LOGIN", module: "auth", resourceType: "User" })).toMatchObject({ can: false, why: "Signing in or out cannot be undone." });
    expect(undoOffer({ action: "UNDO", module: "stock", resourceType: "StockCount" }).can).toBe(false);
    expect(undoOffer({ action: "REVERSE", module: "sale", resourceType: "Sale" }).can).toBe(false);
    expect(undoOffer({ action: "IMPORT", module: "customer", resourceType: "Contact" }).can).toBe(false);
    expect(undoOffer({ action: "UPDATE", module: "repair", resourceType: "RepairJob" }).can).toBe(false);
  });
});

describe("undo a finished stock count", () => {
  beforeEach(() => { moveStock.mockReset(); audit.mockReset(); });

  it("puts the stock movement back and records the undo", async () => {
    const updated: unknown[] = [];
    const tx = {
      auditLog: {
        findFirst: vi.fn(async (q: { where: { action?: string } }) => q.where.action === "UNDO" ? null : log),
      },
      stockCount: {
        findFirst: vi.fn(async () => ({ id: "c1", txnNo: "STC-000007", status: "COMPLETED", notes: null, businessId: "b" })),
        update: vi.fn(async (args: unknown) => { updated.push(args); }),
      },
      itemSerial: { findMany: vi.fn(async () => []) },
      stockMovement: { findMany: vi.fn(async () => [{ id: "m", itemId: "glass", branchId: "br", quantity: -3 }]) },
    };
    const r = await undoAuditEntry(tx as unknown as Tx, { businessId: "b", userId: "owner", logId: "log1" });
    expect(r.summary).toContain("STC-000007");
    expect(moveStock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ quantity: 3, refType: "STOCK_COUNT_UNDO", allowNegative: false }));
    expect(updated).toEqual([expect.objectContaining({ data: expect.objectContaining({ status: "UNDONE" }) })]);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "UNDO", after: expect.objectContaining({ undoOf: "log1" }) }));
  });

  it("refuses when a counted phone has since been sold", async () => {
    const tx = {
      auditLog: { findFirst: vi.fn(async (q: { where: { action?: string } }) => q.where.action === "UNDO" ? null : log) },
      stockCount: { findFirst: vi.fn(async () => ({ id: "c1", txnNo: "STC-000007", status: "COMPLETED", notes: null })) },
      itemSerial: {
        findMany: vi.fn(async (q: { where: { notes: { contains: string } } }) =>
          q.where.notes.contains.includes("found") ? [{ imei: "111", status: "SOLD" }] : []),
      },
      stockMovement: { findMany: vi.fn(async () => []) },
    };
    await expect(undoAuditEntry(tx as unknown as Tx, { businessId: "b", userId: "owner", logId: "log1" })).rejects.toMatchObject({ status: 422 });
    expect(moveStock).not.toHaveBeenCalled();
  });

  it("does not undo a sign-in", async () => {
    const tx = {
      auditLog: { findFirst: vi.fn(async () => ({ ...log, action: "LOGIN", module: "auth", resourceType: "User" })) },
    };
    await expect(undoAuditEntry(tx as unknown as Tx, { businessId: "b", userId: "owner", logId: "log1" })).rejects.toMatchObject({ status: 422 });
  });
});
