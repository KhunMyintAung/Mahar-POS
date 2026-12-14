import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Tx } from "@/lib/prisma";
import { formatQtyChange, ledgerKind, toLedgerRow, toPriceRow } from "@/lib/itemHistory";
import { loadItemHistory } from "@/services/itemHistoryService";
import { ItemHistory, type ItemHistoryData } from "@/components/ItemHistory";

describe("stock ledger kinds and price rows", () => {
  it("groups every stock change into Purchase, Sale, Repair, Adjust or Return", () => {
    expect(ledgerKind("PURCHASE")).toBe("Purchase");
    expect(ledgerKind("TRADE_IN")).toBe("Purchase");
    expect(ledgerKind("SALE")).toBe("Sale");
    expect(ledgerKind("REPAIR_USE")).toBe("Repair");
    expect(ledgerKind("DAMAGE")).toBe("Adjust");
    expect(ledgerKind("CORRECTION")).toBe("Adjust");
    expect(ledgerKind("ADJUSTMENT")).toBe("Adjust");
    expect(ledgerKind("IMPORT")).toBe("Adjust");
    expect(ledgerKind("STOCK_COUNT")).toBe("Adjust");
    expect(ledgerKind("TRANSFER_IN")).toBe("Adjust");
    expect(ledgerKind("TRANSFER_OUT")).toBe("Adjust");
    expect(ledgerKind("RETURN_IN")).toBe("Return");
    expect(ledgerKind("RETURN_OUT")).toBe("Return");
    expect(ledgerKind("SALE_RETURN")).toBe("Return");
    expect(ledgerKind("PURCHASE_RETURN")).toBe("Return");
  });

  it("prints the change the way the ledger shows it", () => {
    expect(formatQtyChange(10)).toBe("+10");
    expect(formatQtyChange(-1)).toBe("-1");
    const row = toLedgerRow({
      id: "m", type: "SALE", quantity: -1, qtyAfter: 12, createdAt: "2026-11-28T05:57:00.000Z",
      reference: "SAL-000044", staffName: "Su Su",
    });
    expect(row).toMatchObject({
      kind: "Sale", kindLabel: "Sale", quantityChange: "-1", balanceAfter: 12,
      reference: "SAL-000044", staffName: "Su Su", detail: null,
    });
  });

  it("keeps a purchase's date, supplier, unit cost and quantity", () => {
    expect(toPriceRow({ id: "pl", date: "2026-11-02", supplierName: "Aung Parts", unitCost: 150000n, quantity: 10, txnNo: "PUR-000010" }, true))
      .toMatchObject({ date: "2026-11-02", supplierName: "Aung Parts", unitCost: "150000", quantity: 10, txnNo: "PUR-000010", cancelled: false });
    expect(toPriceRow({ id: "pl", date: "2026-11-02", unitCost: 150000n, quantity: 10 }, false).unitCost).toBeNull();
  });
});

const at = (iso: string) => new Date(iso);

function historyDb(found = true) {
  const item = {
    id: "i1", name: "LCD A52", sku: "LCD-A52", barcode: "885", costPrice: 150000n, sellingPrice: 250000n, trackStock: true,
    category: { name: "LCD" }, unit: { name: "pcs" },
    stockLevels: [{ branchId: "br1", quantity: 12 }, { branchId: "br2", quantity: 3 }],
  };
  return {
    item: { findFirst: vi.fn().mockResolvedValue(found ? item : null) },
    stockMovement: { findMany: vi.fn().mockResolvedValue([
      { id: "m-sale", type: "SALE", quantity: -1, qtyAfter: 12, createdAt: at("2026-11-28T05:57:00.000Z"), notes: null, branchId: "br1", createdById: "u1", refType: "SALE", refId: "sale1" },
      { id: "m-buy", type: "PURCHASE", quantity: 10, qtyAfter: 13, createdAt: at("2026-11-02T03:30:00.000Z"), notes: null, branchId: "br1", createdById: "u1", refType: "PURCHASE", refId: "pur1" },
      { id: "m-repair", type: "REPAIR_USE", quantity: -1, qtyAfter: 11, createdAt: at("2026-11-20T04:00:00.000Z"), notes: "for MS1269", branchId: "br1", createdById: "u2", refType: "REPAIR", refId: "job1" },
      { id: "m-adj", type: "DAMAGE", quantity: -2, qtyAfter: 9, createdAt: at("2026-11-21T04:00:00.000Z"), notes: "cracked", branchId: "br2", createdById: "u1", refType: null, refId: null },
      { id: "m-ret", type: "SALE_RETURN", quantity: 1, qtyAfter: 10, createdAt: at("2026-11-22T04:00:00.000Z"), notes: "changed mind", branchId: "br1", createdById: "gone", refType: "SALE_CANCEL", refId: "sale1" },
    ]) },
    purchaseLine: { findMany: vi.fn().mockResolvedValue([
      { id: "pl-old", quantity: 4, unitCost: 180000n, purchase: { date: "2026-03-01", txnNo: "PUR-000002", status: "CANCELLED", supplierId: null, createdAt: at("2026-03-01T02:00:00.000Z") } },
      { id: "pl-buy", quantity: 10, unitCost: 150000n, purchase: { date: "2026-11-02", txnNo: "PUR-000010", status: "COMPLETED", supplierId: "s1", createdAt: at("2026-11-02T03:30:00.000Z") } },
      { id: "pl-foc", quantity: 2, unitCost: 0n, purchase: { date: "2026-11-02", txnNo: "PUR-000011", status: "COMPLETED", supplierId: "s2", createdAt: at("2026-11-02T08:00:00.000Z") } },
    ]) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: "u1", name: "Su Su" }, { id: "u2", name: "Ko Mg" }]) },
    branch: { findMany: vi.fn().mockResolvedValue([{ id: "br1", name: "Main" }, { id: "br2", name: "Second" }]) },
    purchase: { findMany: vi.fn().mockResolvedValue([{ id: "pur1", txnNo: "PUR-000010" }]) },
    sale: { findMany: vi.fn().mockResolvedValue([{ id: "sale1", txnNo: "SAL-000044" }]) },
    repairJob: { findMany: vi.fn().mockResolvedValue([{ id: "job1", jobNo: "MS1269" }]) },
    stockCount: { findMany: vi.fn() },
    stockTransfer: { findMany: vi.fn() },
    contact: { findMany: vi.fn().mockResolvedValue([{ id: "s1", name: "Aung Parts" }, { id: "s2", name: "City Mobile" }]) },
  };
}

function clientData(data: Awaited<ReturnType<typeof loadItemHistory>>): ItemHistoryData {
  return JSON.parse(JSON.stringify(data, (_key, value) => (typeof value === "bigint" ? value.toString() : value)));
}

describe("reading an item's ledger and price history", () => {
  it("fills voucher numbers and staff names, newest movement first", async () => {
    const db = historyDb();
    const history = await loadItemHistory(db as unknown as Tx, { businessId: "b", itemId: "i1", seeCost: true });

    expect(db.item.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "i1", businessId: "b", deletedAt: null },
    }));
    expect(db.stockMovement.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { businessId: "b", itemId: "i1" },
    }));
    expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: "b" }),
    }));
    expect(db.purchaseLine.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { itemId: "i1", purchase: { businessId: "b", deletedAt: null } },
    }));

    expect(history.item).toMatchObject({ name: "LCD A52", totalQty: 15, costPrice: 150000n });
    expect(history.ledger.map((row) => row.id)).toEqual(["m-sale", "m-ret", "m-adj", "m-repair", "m-buy"]);
    expect(history.ledger.map((row) => [row.kind, row.quantityChange, row.balanceAfter, row.reference, row.staffName])).toEqual([
      ["Sale", "-1", 12, "SAL-000044", "Su Su"],
      ["Return", "+1", 10, "SAL-000044", null],
      ["Adjust", "-2", 9, null, "Su Su"],
      ["Repair", "-1", 11, "MS1269", "Ko Mg"],
      ["Purchase", "+10", 13, "PUR-000010", "Su Su"],
    ]);
    expect(history.ledger[2]).toMatchObject({ kindLabel: "Adjustment", detail: "Damaged", notes: "cracked", branchName: "Second" });
    expect(history.ledger[1].detail).toBe("Sale return");
    expect(history.ledger[3].notes).toBe("for MS1269");

    expect(history.priceHistory.map((row) => [row.txnNo, row.supplierName, row.unitCost, row.quantity, row.cancelled])).toEqual([
      ["PUR-000011", "City Mobile", "0", 2, false],
      ["PUR-000010", "Aung Parts", "150000", 10, false],
      ["PUR-000002", null, "180000", 4, true],
    ]);
  });

  it("hides the purchase price from someone who cannot see cost, and limits a branch user to that branch", async () => {
    const db = historyDb();
    const history = await loadItemHistory(db as unknown as Tx, { businessId: "b", itemId: "i1", branchIds: ["br1"], seeCost: false });
    expect(history.item.costPrice).toBe(0n);
    expect(history.item.totalQty).toBe(12);
    expect(history.priceHistory.every((row) => row.unitCost === null)).toBe(true);
    expect(db.stockMovement.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { businessId: "b", itemId: "i1", branchId: { in: ["br1"] } },
    }));
    expect(db.purchaseLine.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { itemId: "i1", purchase: { businessId: "b", deletedAt: null, branchId: { in: ["br1"] } } },
    }));
  });

  it("shows the purchase voucher when a trade-in phone later goes on the shelf", async () => {
    const db = historyDb();
    const movements = await db.stockMovement.findMany();
    movements.push({
      id: "m-qc", type: "TRADE_IN", quantity: 1, qtyAfter: 14, createdAt: at("2026-11-03T03:00:00.000Z"),
      notes: "QC passed", branchId: "br1", createdById: "u1", refType: "ItemSerial", refId: "ser1",
    });
    const withSerial = { ...db, itemSerial: { findMany: vi.fn().mockResolvedValue([{ id: "ser1", imei: "356990112200031", purchaseId: "pur1" }]) } };
    const history = await loadItemHistory(withSerial as unknown as Tx, { businessId: "b", itemId: "i1", seeCost: true });
    expect(withSerial.itemSerial.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { businessId: "b", id: { in: ["ser1"] } },
    }));
    expect(history.ledger.find((row) => row.id === "m-qc")).toMatchObject({
      kind: "Purchase", detail: "Trade-in", quantityChange: "+1", balanceAfter: 14, reference: "PUR-000010", staffName: "Su Su",
    });
  });

  it("does not read movements for an item that is not in this shop", async () => {
    const db = historyDb(false);
    await expect(loadItemHistory(db as unknown as Tx, { businessId: "b", itemId: "other", seeCost: true })).rejects.toThrow(/Item not found/);
    expect(db.stockMovement.findMany).not.toHaveBeenCalled();
  });
});

describe("Item Detail", () => {
  it("shows the ledger, in the shop's time, and the price table", async () => {
    const db = historyDb();
    const data = clientData(await loadItemHistory(db as unknown as Tx, { businessId: "b", itemId: "i1", seeCost: true }));
    const ledger = renderToStaticMarkup(createElement(ItemHistory, { data, showCost: true }));
    expect(ledger).toContain("<span>Last purchase price</span> 0");
    expect(ledger).toContain("Stock Movement History");
    expect(ledger).toContain("Price History");
    expect(ledger).toContain("+10");
    expect(ledger).toContain("-1");
    expect(ledger).toContain("SAL-000044");
    expect(ledger).toContain("PUR-000010");
    expect(ledger).toContain("MS1269");
    expect(ledger).toContain("Su Su");
    expect(ledger).toContain("Ko Mg");
    expect(ledger).toContain("12:27");
    expect(ledger).not.toContain("05:57");
    expect(ledger).toContain("Damaged");
    expect(ledger).toContain("Main");
    expect(ledger).toContain("Second");

    const prices = renderToStaticMarkup(createElement(ItemHistory, { data, showCost: true, initialTab: "prices" }));
    expect(prices).toContain("Aung Parts");
    expect(prices).toContain("City Mobile");
    expect(prices).toContain("1,500");
    expect(prices).toContain("1,800");
    expect(prices).toContain("FOC");
    expect(prices).toContain("2 Nov 2026");
    expect(prices).toContain("1 Mar 2026");
    expect(prices).toContain("CANCELLED");
    expect(prices).toContain(">10<");
    expect(prices).toContain(">4<");
  });

  it("leaves the unit cost off the price table when the viewer cannot see it", async () => {
    const db = historyDb();
    const data = clientData(await loadItemHistory(db as unknown as Tx, { businessId: "b", itemId: "i1", seeCost: false }));
    const prices = renderToStaticMarkup(createElement(ItemHistory, { data, showCost: false, initialTab: "prices" }));
    expect(prices).toContain("Aung Parts");
    expect(prices).not.toContain("1,500");
    expect(prices).not.toContain("Unit cost");
    expect(prices).toContain("Purchase date");
    expect(prices).toContain("Quantity purchased");
  });

  it("says when an item is not stock-counted and when it has never been bought", () => {
    const data: ItemHistoryData = {
      item: {
        id: "i", name: "Delivery fee", sku: "FEE", barcode: null, category: null, unit: null,
        costPrice: "0", sellingPrice: "0", trackStock: false, totalQty: 0,
      },
      ledger: [],
      priceHistory: [],
    };
    expect(renderToStaticMarkup(createElement(ItemHistory, { data, showCost: true }))).toContain("not stock-counted");
    expect(renderToStaticMarkup(createElement(ItemHistory, { data, showCost: true, initialTab: "prices" }))).toContain("No purchases yet");
  });
});
