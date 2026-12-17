import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PrismaPGlite } from "@/device/pgliteAdapter";
import { PrismaClient } from "@/generated/device-prisma";

const state = vi.hoisted(() => ({
  db: null as unknown as PrismaClient,
  user: {
    id: "price-user", name: "Owner", username: "owner", businessId: "price-shop", roleName: "Owner",
    allBranches: false, branchIds: ["price-main"], permissions: ["item.view", "item.manage"], commissionRate: "0",
  } satisfies AuthUser,
}));
vi.mock("@/lib/prisma", () => ({ get prisma() { return state.db; } }));
vi.mock("@/lib/auth", async (original) => ({
  ...await original<typeof import("@/lib/auth")>(),
  getAuthUser: async () => state.user,
}));
vi.mock("@/lib/shopZone", () => ({ inShopZone: (_businessId: string, run: () => unknown) => run() }));

import { GET } from "@/app/api/v1/items/route";
import { POST as importItems } from "@/app/api/v1/items/import/route";
import { POST as buy } from "@/app/api/v1/purchases/route";
import { GET as sales, POST as sell } from "@/app/api/v1/sales/route";
import { receiptForSale } from "@/components/SaleReprint";
import { GET as report } from "@/app/api/v1/reports/full/route";
import { GET as pawnReport } from "@/app/api/v1/pawns/report/route";
import { GET as auditLogs } from "@/app/api/v1/audit-logs/route";
import { POST as undoLog } from "@/app/api/v1/audit-logs/[id]/undo/route";
import { DEFAULT_WARRANTY, phoneCondition, warrantyCardUnits, warrantyOptionsFor } from "@/lib/warranty";
import { qcReady } from "@/services/tradeInService";

let pg: PGlite;
async function itemList(query: string) {
  const response = await GET(new NextRequest(`http://localhost/api/v1/items${query}`), { params: Promise.resolve({}) });
  expect(response.status).toBe(200);
  return (await response.json()).data.items;
}

async function csvImport(csv: string, commit: boolean) {
  const response = await importItems(new NextRequest("http://localhost/api/v1/items/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ csv, commit, branchId: "price-main" }),
  }), { params: Promise.resolve({}) });
  expect(response.status).toBe(200);
  return (await response.json()).data;
}

beforeAll(async () => {
  pg = await PGlite.create();
  const migrations = join(process.cwd(), "prisma/migrations");
  for (const dir of readdirSync(migrations, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    await pg.exec(readFileSync(join(migrations, dir.name, "migration.sql"), "utf8"));
  }
  state.db = new PrismaClient({ adapter: new PrismaPGlite(pg) });
  await state.db.business.create({
    data: {
      id: state.user.businessId, name: "Price test shop",
      branches: { create: [{ id: "price-main", name: "Main", code: "M" }, { id: "price-other", name: "Other", code: "O" }] },
    },
  });
  const role = await state.db.role.create({ data: { businessId: state.user.businessId, name: "Owner", permissions: "[]" } });
  await state.db.user.create({
    data: { id: state.user.id, businessId: state.user.businessId, roleId: role.id, username: state.user.username, name: state.user.name, passwordHash: "unused" },
  });
  await state.db.item.createMany({
    data: [
      { id: "bought", businessId: state.user.businessId, sku: "BOUGHT", name: "Bought item", costPrice: 230_000n },
      { id: "opening", businessId: state.user.businessId, sku: "OPEN", name: "Opening stock only", costPrice: 120_000n },
    ],
  });
  const day = "2026-12-10";
  const fixtures = [
    { txnNo: "PUR-1", date: day, createdAt: new Date(`${day}T01:00:00Z`), amount: 100_000n },
    { txnNo: "PUR-2", date: day, createdAt: new Date(`${day}T02:00:00Z`), amount: 175_000n },
    { txnNo: "PUR-3", date: "2026-12-09", createdAt: new Date("2026-12-14T01:00:00Z"), amount: 250_000n },
    { txnNo: "PUR-4", date: "2026-12-11", status: "CANCELLED", amount: 300_000n },
    { txnNo: "PUR-5", date: "2026-12-12", deletedAt: new Date("2026-12-12T01:00:00Z"), amount: 350_000n },
    { txnNo: "PUR-6", date: "2026-12-13", branchId: "price-other", amount: 400_000n },
  ];
  for (const { amount, ...purchase } of fixtures) {
    await state.db.purchase.create({
      data: {
        businessId: state.user.businessId, branchId: "price-main", createdById: state.user.id,
        subtotal: amount, total: amount, paidAmount: 0n, ...purchase,
        lines: { create: { itemId: "bought", quantity: 1, unitCost: amount, lineTotal: amount } },
      },
    });
  }
}, 30000);

afterAll(async () => {
  await state.db?.$disconnect();
  await pg?.close();
});

it("skips a conflicting SKU in preview and commit while keeping valid stock updates", async () => {
  const first = await state.db.item.create({ data: {
    businessId: state.user.businessId, sku: "IMPORT-COLLISION", name: "Redmi Note 8", sellingPrice: 80_000_00n,
  } });
  const second = await state.db.item.create({ data: {
    businessId: state.user.businessId, sku: "IMPORT-SAME", name: "Vivo Y81", sellingPrice: 68_000_00n,
  } });
  for (const item of [first, second]) {
    await state.db.stockLevel.create({ data: { itemId: item.id, branchId: "price-main", quantity: 1 } });
  }
  const csv = [
    "name,sku,price,stock",
    "ZawGyi Redmi Note 14,IMPORT-COLLISION,17000,3",
    "vivo y81,import-same,68000,2",
  ].join("\n");
  const preview = await csvImport(csv, false);
  expect(preview).toMatchObject({ willUpdate: 1, willCreate: 0 });
  expect(preview.planned).toMatchObject([{ action: "UPDATE", sku: second.sku, currentStock: 1, quantity: 2 }]);
  expect(preview.rejected).toMatchObject([{ row: 2, reason: expect.stringContaining("SKU IMPORT-COLLISION belongs to Redmi Note 8") }]);

  const result = await csvImport(csv, true);
  expect(result).toMatchObject({ created: 0, updated: 1, rejected: preview.rejected });
  expect(await state.db.item.findUnique({ where: { id: first.id } })).toMatchObject({ sellingPrice: first.sellingPrice });
  for (const [item, quantity] of [[first, 1], [second, 2]] as const) {
    expect(await state.db.stockLevel.findUnique({ where: { itemId_branchId: { itemId: item.id, branchId: "price-main" } } })).toMatchObject({ quantity });
  }
});

it("keeps a generated SKU from taking an explicit SKU used later in the same file", async () => {
  const csv = "name,sku,stock\nAbcdef Alpha,,1\nAbcdef Beta,ABCDEF-0001,3";
  const result = await csvImport(csv, true);
  expect(result).toMatchObject({ created: 2, updated: 0, rejected: [] });
  const items = await state.db.item.findMany({
    where: { businessId: state.user.businessId, sku: { startsWith: "ABCDEF-" } }, orderBy: { sku: "asc" },
  });
  expect(items).toMatchObject([{ name: "Abcdef Beta", sku: "ABCDEF-0001" }, { name: "Abcdef Alpha", sku: "ABCDEF-0002" }]);
});

it("returns the latest completed purchase in the user's branches without altering inventory cost", async () => {
  const list = await itemList("?latestPurchasePrice=1");
  expect(list).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "bought", latestPurchasePrice: "175000", costPrice: "230000" }),
    expect.objectContaining({ id: "opening", latestPurchasePrice: null, costPrice: "120000" }),
  ]));
  expect(list.every((item: object) => !Object.hasOwn(item, "purchaseLines"))).toBe(true);
  expect((await itemList("")).every((item: object) => !Object.hasOwn(item, "latestPurchasePrice"))).toBe(true);
  state.user = { ...state.user, roleName: "Cashier", permissions: ["item.view"] };
  const restricted = await itemList("?latestPurchasePrice=1");
  expect(restricted.every((item: { costPrice: string }) => item.costPrice === "0" && !Object.hasOwn(item, "latestPurchasePrice"))).toBe(true);
});

it("files a newly bought phone under Second and makes its warranty card available after the sale", async () => {
  state.user = { ...state.user, roleName: "Owner", permissions: ["item.view", "item.manage", "purchase.create", "sale.create", "sale.view"] };
  const response = await buy(new NextRequest("http://localhost/api/v1/purchases", {
    method: "POST",
    body: JSON.stringify({
      branchId: "price-main", date: "2026-12-13", tradeIn: true, seller: { name: "Trade-in test seller" },
      lines: [], newTradeInPhone: { name: "Test handset", sellingPrice: "110000", unitPrice: "80000", imei: "123456789012345" },
    }),
  }), { params: Promise.resolve({}) });
  expect(response.status, await response.clone().text()).toBe(201);
  const items = await itemList("?q=Test%20handset");
  expect(items).toMatchObject([{ category: { name: "Second", parentName: "Phone" }, trackSerial: true }]);
  const condition = phoneCondition(items[0]);
  expect(condition).toBe("SECOND");
  expect(warrantyOptionsFor(DEFAULT_WARRANTY, condition)).toEqual(DEFAULT_WARRANTY.secondHand);
  const unit = await state.db.itemSerial.findFirstOrThrow({ where: { itemId: items[0].id } });
  expect(unit.status).toBe("QC");
  await prisma.$transaction((tx) => qcReady(tx, {
    businessId: state.user.businessId, userId: state.user.id, serialId: unit.id, grade: "B", bodyCondition: "Light scratches",
  }));
  const wallet = await state.db.wallet.create({
    data: { businessId: state.user.businessId, branchId: "price-main", name: "Warranty test cash", code: "WARRANTY-CASH" },
  });
  const warranty = warrantyOptionsFor(DEFAULT_WARRANTY, condition)[0];
  const context = { params: Promise.resolve({}) };
  const checkout = await sell(new NextRequest("http://localhost/api/v1/sales", {
    method: "POST",
    body: JSON.stringify({
      branchId: "price-main", date: "2026-12-13", paidAmount: "110000", walletId: wallet.id,
      lines: [{ itemId: items[0].id, quantity: 1, unitPrice: "110000", imeis: [unit.imei], warranty: warranty.label, warrantyDays: warranty.days, warrantyCondition: condition }],
    }),
  }), context);
  expect(checkout.status, await checkout.clone().text()).toBe(201);
  const { txnNo } = (await checkout.json()).data;
  const history = await sales(new NextRequest(`http://localhost/api/v1/sales?q=${txnNo}`), context);
  const savedSale = (await history.json()).data.sales[0];
  expect(savedSale.status).toBe("COMPLETED");
  expect(warrantyCardUnits(receiptForSale(savedSale, undefined).lines)).toMatchObject([
    { name: "Test handset", warrantyCondition: "SECOND", warranty: warranty.label, warrantyUntil: expect.any(String), imeis: [unit.imei] },
  ]);
});

it("gates both detailed report APIs for Free shops", async () => {
  state.user = { ...state.user, permissions: ["report.view", "pawn.manage"] };
  const context = { params: Promise.resolve({}) };
  const request = new NextRequest("http://localhost/api/v1/reports/full?period=day&date=2026-12-13");
  await state.db.business.update({ where: { id: state.user.businessId }, data: { proUntil: null } });
  expect((await report(request, context)).status).toBe(403);
  expect((await pawnReport(new NextRequest("http://localhost/api/v1/pawns/report?month=2026-12"), context)).status).toBe(403);
  await state.db.business.update({ where: { id: state.user.businessId }, data: { proUntil: new Date(Date.now() + 86_400_000) } });
  expect((await report(request, context)).status).toBe(200);
});

it("keeps audit undo owner-only and marks entries undone across audit filters", async () => {
  const businessId = state.user.businessId;
  const entry = await state.db.auditLog.create({
    data: { businessId, action: "CREATE", module: "audit-test", resourceType: "Item" },
  });
  await state.db.auditLog.create({
    data: { businessId, action: "UNDO", module: "audit-test", after: JSON.stringify({ undoOf: entry.id }) },
  });
  const context = { params: Promise.resolve({ id: entry.id }) };
  const list = new NextRequest("http://localhost/api/v1/audit-logs?module=audit-test&action=CREATE");
  state.user = { ...state.user, roleName: "Manager", permissions: ["audit.view"] };
  const rejected = await undoLog(new NextRequest(`http://localhost/api/v1/audit-logs/${entry.id}/undo`, {
    method: "POST", body: JSON.stringify({ confirm: true }),
  }), context);
  expect(rejected.status).toBe(403);
  expect((await (await auditLogs(list, context)).json()).data).toMatchObject({ total: 1, undone: [] });
  state.user = { ...state.user, roleName: "Owner" };
  expect((await (await auditLogs(list, context)).json()).data).toMatchObject({ total: 1, undone: [entry.id] });
});
