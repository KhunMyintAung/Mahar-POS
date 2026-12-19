import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PrismaPGlite } from "@/device/pgliteAdapter";
import { PrismaClient } from "@/generated/device-prisma";
import type { AuthUser } from "@/lib/auth";
import { todayBusinessDate } from "@/lib/dates";
import { PARTNER_SHOP_SETTINGS_KEY } from "@/lib/partnerShopSettings";
import { PARTNER_REPAIR_PAYMENT, type PartnerWorkspace } from "@/lib/partnerWorkspace";

const { state } = vi.hoisted(() => ({
  state: {
    db: null as unknown as PrismaClient,
    user: {
      id: "staff", businessId: "merchant", username: "staff", name: "Staff", roleName: "Owner",
      allBranches: false, branchIds: ["main"], commissionRate: "0",
      permissions: ["repair.view", "repair.update", "wallet.view", "income_expense.create"],
    } satisfies AuthUser,
  },
}));
vi.mock("@/lib/prisma", () => ({ get prisma() { return state.db; } }));
vi.mock("@/lib/auth", async (original) => ({
  ...await original<typeof import("@/lib/auth")>(),
  getAuthUser: async () => state.user,
}));
vi.mock("@/lib/shopZone", () => ({ inShopZone: (_businessId: string, run: () => unknown) => run() }));

import { GET as getWorkspace, PUT as save, POST as settle } from "@/app/api/v1/repairs/partners/workspace/route";
import { POST as link } from "@/app/api/v1/repairs/partners/portal/route";
import { GET as portal, POST as partner } from "@/app/api/public/partner-repairs/[token]/route";
import { GET as activatePartner } from "@/app/partner-repairs/[token]/[access]/route";
import { GET as getSettings } from "@/app/api/v1/settings/route";
import { buildReport } from "@/services/reportService";
import { activeDates } from "@/services/offDayService";

let pg: PGlite;
const workspaceUrl = "/api/v1/repairs/partners/workspace?branchId=main";
const linkUrl = "/api/v1/repairs/partners/portal?branchId=main";
const authContext = { params: Promise.resolve({}) };
const request = (path: string, body?: unknown, method = "POST") => new NextRequest("http://localhost" + path, body === undefined ? undefined : {
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

async function ok<T>(response: Response): Promise<T> {
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(200);
  return result.data as T;
}

beforeAll(async () => {
  vi.stubEnv("AUTH_SECRET", "partner-integration-test-only");
  vi.stubEnv("NODE_ENV", "production");
  pg = await PGlite.create();
  const migrations = join(process.cwd(), "prisma/migrations");
  for (const dir of readdirSync(migrations, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    await pg.exec(readFileSync(join(migrations, dir.name, "migration.sql"), "utf8"));
  }
  const { db, user } = Object.assign(state, { db: new PrismaClient({ adapter: new PrismaPGlite(pg) }) });
  await db.business.create({
    data: { id: user.businessId, name: "Local test shop", branches: {
      create: [{ id: "main", name: "Main", code: "M" }, { id: "other", name: "Other", code: "O" }],
    } },
  });
  const role = await db.role.create({ data: { businessId: user.businessId, name: "Owner", permissions: "[]" } });
  await db.user.create({ data: {
    id: user.id, businessId: user.businessId, roleId: role.id, username: user.username, name: user.name, passwordHash: "unused",
  } });
  await db.wallet.createMany({ data: [
    { id: "cash", businessId: user.businessId, branchId: "main", code: "CASH", name: "Cash", type: "CASH", currency: "MMK" },
    { id: "other-cash", businessId: user.businessId, branchId: "other", code: "OTHER", name: "Other Cash", type: "CASH", currency: "MMK" },
  ] });
  await db.systemSetting.createMany({ data: [
    { businessId: user.businessId, key: "modules", value: JSON.stringify({ mode: "BOTH", category: "MOBILE_SHOP" }) },
    { businessId: user.businessId, key: PARTNER_SHOP_SETTINGS_KEY, value: JSON.stringify({ enabled: true, approvalRequired: true }) },
  ] });
}, 30000);

afterAll(async () => {
  await state.db?.$disconnect();
  await pg?.close();
  vi.unstubAllEnvs();
});

it("publishes the quote, receives an approval, and counts a concurrent settlement once", async () => {
  const now = new Date().toISOString();
  const initial = await ok<PartnerWorkspace>(await getWorkspace(request(workspaceUrl), authContext));
  expect(initial).toEqual({ revision: 0, partners: [], jobs: [], receipts: [] });
  const saved = await ok<PartnerWorkspace>(await save(request(workspaceUrl, {
    ...initial, partners: [{ name: "Repair Partner", contact: "" }],
    jobs: [{
      no: "PR-0001", shop: "Repair Partner", model: "Test phone", owner: "Test Customer", notes: "Internal",
      status: "WAITING", work: [{ id: "work", name: "Display repair" }], parts: [], quote: "190000",
      approvalRequired: true, receivedAt: now, quoteRequestedAt: now,
    }],
  }, "PUT"), authContext));
  const created = await ok<{ id: string; token: string; workspace: PartnerWorkspace }>(await link(request(linkUrl, {
    action: "create", partner: "Repair Partner", revision: saved.revision,
  }), authContext));
  const context = { params: Promise.resolve({ token: created.token }) };
  const url = "/api/public/partner-repairs/token?shop=repair-partner";
  const quote = await ok<{ rows: { quoteVersion: string; fee: string; notes?: string }[] }>(await portal(request(url), context));
  expect(quote.rows[0]).toMatchObject({ fee: "19000000" });
  expect(quote.rows[0].notes).toBeUndefined();
  expect((await portal(request(url.replace("repair-partner", "wrong-shop")), context)).status).toBe(404);
  const activation = await activatePartner(request("/partner-repairs/repair-partner/access"), {
    params: Promise.resolve({ token: "repair-partner", access: created.token }),
  });
  expect(activation.status).toBe(302);
  expect(activation.headers.get("location")).toBe("/partner-repairs/repair-partner/");
  expect(activation.headers.get("set-cookie")).toContain("HttpOnly");
  const sessionUrl = "http://localhost/api/public/partner-repairs/session?shop=repair-partner";
  const session = { params: Promise.resolve({ token: "session" }) };
  expect((await portal(new NextRequest(sessionUrl), session)).status).toBe(404);
  const cookie = activation.headers.get("set-cookie")!.split(";")[0];
  const authorized = new NextRequest(sessionUrl, { headers: { cookie } });
  expect((await portal(authorized, session)).status).toBe(200);
  await ok(await partner(request(url, {
    action: "decide", no: "PR-0001", quoteVersion: quote.rows[0].quoteVersion, approved: true, comment: "Please repair",
  }), context));
  const approval = await ok<{ decisions: { approved: boolean }[] }>(await link(request(linkUrl, {
    action: "sync", id: created.id,
  }), authContext));
  expect(approval.decisions).toMatchObject([{ approved: true }]);

  const collected = await ok<PartnerWorkspace>(await save(request(workspaceUrl, {
    ...created.workspace,
    jobs: [{ ...created.workspace.jobs[0], status: "DONE", deliveredAt: now }],
  }, "PUT"), authContext));
  const before = await ok<{ amountDue: string; receipts: unknown[] }>(await portal(request(url), context));
  expect(before).toMatchObject({ amountDue: "19000000", receipts: [] });
  const payment = { requestId: crypto.randomUUID(), revision: collected.revision, shop: "Repair Partner", walletId: "cash", jobs: ["PR-0001"] };
  expect((await settle(request(workspaceUrl, { ...payment, walletId: "other-cash" }), authContext)).status).toBe(422);
  expect((await getWorkspace(request(workspaceUrl.replace("main", "other")), authContext)).status).toBe(403);
  const concurrent = await Promise.all([
    settle(request(workspaceUrl, payment), authContext),
    settle(request(workspaceUrl, payment), authContext),
  ]);
  const [first, retry] = await Promise.all(concurrent.map((response) => ok<{ workspace: PartnerWorkspace; receipt: PartnerWorkspace["receipts"][number] }>(response)));
  expect(first.receipt).toEqual(retry.receipt);
  expect(first.workspace.receipts).toHaveLength(1);
  expect((await settle(request(workspaceUrl, { ...payment, requestId: crypto.randomUUID(), revision: first.workspace.revision }), authContext)).status).toBe(409);
  expect((await save(request(workspaceUrl, {
    ...first.workspace, jobs: [{ ...first.workspace.jobs[0], quote: "1" }],
  }, "PUT"), authContext)).status).toBe(409);
  expect(await state.db.walletLedgerEntry.count({ where: { refType: PARTNER_REPAIR_PAYMENT } })).toBe(1);
  expect((await state.db.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(19_000_000n);
  expect(await state.db.incomeExpense.count()).toBe(0);

  const day = todayBusinessDate();
  const daily = await buildReport(state.user.businessId, day, day, ["main"]);
  const monthly = await buildReport(state.user.businessId, day.slice(0, 7) + "-01", day, ["main"]);
  for (const report of [daily, monthly]) {
    expect(report.totals).toMatchObject({ service: 19_000_000n, cashIn: 19_000_000n });
    expect(report.wallets).toMatchObject([{ closing: 19_000_000n, moneyIn: 19_000_000n }]);
  }
  expect(await activeDates(state.user.businessId, day, day, ["main"])).toEqual(new Set([day]));
  const publicPaid = await ok<{ amountDue: string; receipts: { id: string; lines: unknown[] }[] }>(await portal(request(url), context));
  expect(publicPaid).toMatchObject({ amountDue: "0", receipts: [{ id: first.receipt.id, lines: [{ amount: "19000000", model: "Test phone", repair: "Display repair" }] }] });
  expect(JSON.stringify(publicPaid)).not.toContain(first.receipt.ledgerId);
  const settings = await ok<{ settings: Record<string, unknown> }>(await getSettings(request("/api/v1/settings"), authContext));
  expect(Object.keys(settings.settings).every((key) => !key.startsWith("partner_workspace_") && !key.startsWith("partner_portal_"))).toBe(true);
  await ok(await link(request(linkUrl, { action: "revoke", id: created.id, revision: first.workspace.revision }), authContext));
  expect((await portal(request(url), context)).status).toBe(404);
  expect((await portal(authorized, session)).status).toBe(404);
}, 30000);
