import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/auth";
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

let pg: PGlite;
async function itemList(query: string) {
  const response = await GET(new NextRequest(`http://localhost/api/v1/items${query}`), { params: Promise.resolve({}) });
  expect(response.status).toBe(200);
  return (await response.json()).data.items;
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
