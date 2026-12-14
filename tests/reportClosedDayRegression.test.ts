import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const mocks = vi.hoisted(() => ({
  db: {
    systemSetting: { findUnique: vi.fn(), upsert: vi.fn() },
    business: { findUnique: vi.fn() },
    sale: { groupBy: vi.fn() },
    purchase: { groupBy: vi.fn() },
    incomeExpense: { groupBy: vi.fn() },
    billerTxn: { findMany: vi.fn() },
    moneyService: { findMany: vi.fn() },
    walletLedgerEntry: { findMany: vi.fn() },
    repairJob: { findMany: vi.fn() },
    receivablePayment: { findMany: vi.fn() },
    payablePayment: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
  auth: vi.fn(), audit: vi.fn(),
  offDays: null as unknown,
  repairMoney: "record" as "record" | "job",
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth", () => ({ getAuthUser: mocks.auth, can: (user: { permissions: string[] }, perm: string) => user.permissions.includes(perm) }));
vi.mock("@/lib/shopZone", () => ({ inShopZone: (_id: string, fn: () => unknown) => fn() }));

import { businessDateOf, dateRangeUtc, setShopZone } from "@/lib/dates";
import { countDays } from "@/lib/offDays";
import { reportActivityDays, type ReportActivityFacts } from "@/lib/reportActivityDays";
import { activeDates, offDayReport } from "@/services/offDayService";
import { GET, PUT } from "@/app/api/v1/reports/off-days/route";

const db = mocks.db;
const date = "2026-11-24";
const at = new Date("2026-11-24T04:00:00Z");
const options = { from: date, to: date, repairMoney: "record" as const, timeZone: "Asia/Yangon" };
const request = (body: unknown) => new NextRequest("http://localhost/api/v1/reports/off-days", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const context = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-29T10:00:00Z"));
  setShopZone("Asia/Yangon");
  mocks.offDays = null;
  mocks.repairMoney = "record";
  db.systemSetting.findUnique.mockImplementation(async ({ where }) => {
    const key = where.businessId_key.key;
    if (key === "repair_flow") return { value: JSON.stringify({ money: mocks.repairMoney, parts: "job" }) };
    return mocks.offDays === null ? null : { value: JSON.stringify(mocks.offDays) };
  });
  db.business.findUnique.mockResolvedValue({ createdAt: new Date("2026-11-01T04:00:00Z"), proUntil: new Date("2026-12-31T00:00:00Z") });
  for (const model of [db.sale, db.purchase, db.incomeExpense]) model.groupBy.mockResolvedValue([]);
  for (const model of [db.billerTxn, db.moneyService, db.walletLedgerEntry, db.repairJob, db.receivablePayment, db.payablePayment]) model.findMany.mockResolvedValue([]);
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.systemSetting.upsert.mockResolvedValue({});
  mocks.audit.mockResolvedValue(undefined);
  mocks.auth.mockResolvedValue({ id: "owner-1", businessId: "shop-1", permissions: ["report.view", "settings.manage"] });
});
afterEach(() => {
  vi.useRealTimers();
  setShopZone(undefined);
});

describe("pure operating-activity facts (synthetic, not production assertions)", () => {
  it("an actually empty Nov 24 is closed without a weekly/manual mark", () => {
    const active = reportActivityDays({}, options);
    expect(countDays(date, date, "2026-11-29", active, { weekly: [], days: [] })).toMatchObject({ open: 0, off: 1, none: 0, offDates: [date] });
  });

  it.each(["sales", "entries", "purchases", "debtPayments"] as const)("a valid %s source marks its calendar date active", (source) => {
    expect(reportActivityDays({ [source]: [{ date, status: "COMPLETED", deletedAt: null }] }, options)).toEqual(new Set([date]));
  });

  it("deleted/cancelled sales or purchases and reversed expenses do not mark activity", () => {
    expect(reportActivityDays({ sales: [{ date, deletedAt: at }, { date, status: "CANCELLED" }], purchases: [{ date, status: "CANCELLED" }], entries: [{ date, status: "REVERSED" }] }, options).size).toBe(0);
  });

  it("void biller/customer money transactions and float adjustments do not mark activity", () => {
    expect(reportActivityDays({ billers: [{ createdAt: at, kind: "SALE", voidedAt: at }, { createdAt: at, kind: "ADJUST" }], moneyServices: [{ createdAt: at, kind: "CASHOUT", voidedAt: at }] }, options).size).toBe(0);
  });

  it.each(["SALE", "TOPUP"])("valid biller %s activity counts without assuming any profit", (kind) => {
    expect(reportActivityDays({ billers: [{ createdAt: at, kind }] }, options)).toEqual(new Set([date]));
  });

  it.each(["TRANSFER", "CASHOUT"])("valid customer %s counts even with no fee or net wallet change", (kind) => {
    expect(reportActivityDays({ moneyServices: [{ createdAt: at, kind }] }, options)).toEqual(new Set([date]));
  });

  it.each(["OPENING", "ADJUSTMENT", "REVERSAL", "TRANSFER_IN", "TRANSFER_OUT", "SALE", "PURCHASE", "INCOME", "EXPENSE", "MONEY_SERVICE"])("a raw %s ledger timestamp alone is not operating activity", (refType) => {
    expect(reportActivityDays({ ledger: [{ createdAt: at, refType, amount: 15_000_00n }] }, options).size).toBe(0);
  });

  it("record-only job intake/delivery and internal paid/cost values cannot open a day", () => {
    expect(reportActivityDays({ repairJobs: [{ receivedAt: at, deliveredAt: at, status: "DELIVERED" }] }, options).size).toBe(0);
  });

  it("job-mode live intake/delivery is activity but deleted/cancelled jobs are not", () => {
    const jobMode = { ...options, repairMoney: "job" as const };
    expect(reportActivityDays({ repairJobs: [{ receivedAt: at, status: "RECEIVED" }] }, jobMode)).toEqual(new Set([date]));
    expect(reportActivityDays({ repairJobs: [{ deliveredAt: at, status: "DELIVERED", deletedAt: at }, { receivedAt: at, status: "CANCELLED" }] }, jobMode).size).toBe(0);
  });

  it.each(["REPAIR_DEPOSIT", "REPAIR_PAYMENT"])("real %s money remains activity after switching to record-only, including refund days", (refType) => {
    expect(reportActivityDays({ ledger: [{ createdAt: at, refType, amount: 15_000_00n }] }, options)).toEqual(new Set([date]));
    expect(reportActivityDays({ ledger: [{ createdAt: at, refType, amount: 0n }] }, options).size).toBe(0);
  });

  it.each([
    ["Asia/Yangon", "2026-11-23T17:30:00.000Z", "2026-11-24T17:30:00.000Z"],
    ["Asia/Bangkok", "2026-11-23T17:00:00.000Z", "2026-11-24T17:00:00.000Z"],
  ])("respects %s midnight with an inclusive start and exclusive following day", (timeZone, start, end) => {
    setShopZone(timeZone);
    const range = dateRangeUtc(date);
    expect(range).toEqual({ gte: new Date(start), lt: new Date(end) });
    const facts: ReportActivityFacts = { billers: [
      { kind: "SALE", createdAt: new Date(Date.parse(start) - 1) },
      { kind: "SALE", createdAt: new Date(start) },
      { kind: "SALE", createdAt: new Date(Date.parse(end) - 1) },
      { kind: "SALE", createdAt: new Date(end) },
    ] };
    expect(reportActivityDays(facts, { ...options, timeZone })).toEqual(new Set([date]));
    expect(reportActivityDays({ billers: [facts.billers![0], facts.billers![3]] }, { ...options, timeZone }).size).toBe(0);
    expect(businessDateOf(new Date(start), timeZone)).toBe(date);
  });

  it("does not timezone-convert backdated calendar-date strings or include outside-range facts", () => {
    expect(reportActivityDays({ sales: [{ date }, { date: "2026-11-23" }, { date: "2026-11-25" }, { date: "2026-02-30" }] }, { ...options, timeZone: "Asia/Bangkok" })).toEqual(new Set([date]));
  });
});

describe("tenant/branch-scoped off-day service", () => {
  it("reports an empty requested day closed and does not query record-only job fields", async () => {
    const result = await offDayReport("shop-1", date, date, ["branch-1"]);
    expect(result.period).toMatchObject({ open: 0, off: 1, none: 0, offDates: [date] });
    expect(db.repairJob.findMany).not.toHaveBeenCalled();
    expect(db.business.findUnique).toHaveBeenCalledWith({ where: { id: "shop-1" }, select: { createdAt: true } });
  });

  it("uses completed/live source filters and never queries every ledger reference", async () => {
    await activeDates("shop-1", date, date, ["branch-1"]);
    for (const model of [db.sale, db.purchase, db.incomeExpense]) {
      expect(model.groupBy.mock.calls[0][0].where).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, status: "COMPLETED", deletedAt: null, date: { gte: date, lte: date } });
    }
    expect(db.billerTxn.findMany.mock.calls[0][0].where).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, voidedAt: null, kind: { in: ["TOPUP", "SALE"] } });
    expect(db.moneyService.findMany.mock.calls[0][0].where).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, voidedAt: null, kind: { in: ["TRANSFER", "CASHOUT"] } });
    expect(db.walletLedgerEntry.findMany.mock.calls[0][0].where).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, refType: { in: ["REPAIR_DEPOSIT", "REPAIR_PAYMENT"] }, amount: { gt: 0n } });
    expect(db.receivablePayment.findMany.mock.calls[0][0].where.receivable).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, deletedAt: null });
    expect(db.payablePayment.findMany.mock.calls[0][0].where.payable).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, deletedAt: null });
  });

  it("preserves an empty permitted branch set rather than widening scope", async () => {
    await activeDates("shop-1", date, date, []);
    expect(db.sale.groupBy.mock.calls[0][0].where.branchId).toEqual({ in: [] });
    expect(db.walletLedgerEntry.findMany.mock.calls[0][0].where.branchId).toEqual({ in: [] });
  });

  it("uses Bangkok date bounds instead of server/UTC calendar midnight", async () => {
    setShopZone("Asia/Bangkok");
    await activeDates("thai-shop", date, date, ["thai-branch"]);
    expect(db.billerTxn.findMany.mock.calls[0][0].where.createdAt).toEqual({ gte: new Date("2026-11-23T17:00:00Z"), lt: new Date("2026-11-24T17:00:00Z") });
  });

  it("counts legitimate zero-fee customer services and sourced dates as open", async () => {
    db.moneyService.findMany.mockResolvedValue([{ createdAt: at, kind: "CASHOUT" }]);
    expect((await offDayReport("shop-1", date, date)).period).toMatchObject({ open: 1, off: 0 });
  });

  it("preserves explicit open and closed overrides in both period and year counts", async () => {
    mocks.offDays = { weekly: [2], days: [], openDays: [date] };
    let result = await offDayReport("shop-1", date, date);
    expect(result.period).toMatchObject({ open: 1, off: 0 });
    expect(result.year.openDates).toContain(date);
    mocks.offDays = { weekly: [], days: [date] };
    db.sale.groupBy.mockResolvedValue([{ date }]);
    result = await offDayReport("shop-1", date, date);
    expect(result.period).toMatchObject({ open: 0, off: 1 });
    expect(result.year.offDates).toContain(date);
  });

  it("does not count days before the shop began, or future dates", async () => {
    db.business.findUnique.mockResolvedValue({ createdAt: new Date("2026-11-25T04:00:00Z") });
    expect((await offDayReport("shop-1", date, date)).period).toMatchObject({ open: 0, off: 0 });
    expect((await offDayReport("shop-1", "2026-12-01", "2026-12-31")).period).toMatchObject({ open: 0, off: 0 });
  });

  it("retains earlier imported business records as the start date", async () => {
    db.business.findUnique.mockResolvedValue({ createdAt: new Date("2026-11-25T04:00:00Z") });
    db.sale.groupBy.mockResolvedValue([{ date }]);
    expect((await offDayReport("shop-1", date, date)).period).toMatchObject({ open: 1, off: 0 });
  });

  it("queries live job-mode repair events with tenant and branch filters", async () => {
    mocks.repairMoney = "job";
    db.repairJob.findMany.mockResolvedValue([{ receivedAt: at, deliveredAt: null, status: "RECEIVED" }]);
    expect(await activeDates("shop-1", date, date, ["branch-1"])).toEqual(new Set([date]));
    expect(db.repairJob.findMany.mock.calls[0][0].where).toMatchObject({ businessId: "shop-1", branchId: { in: ["branch-1"] }, status: { not: "CANCELLED" }, deletedAt: null });
  });
});

describe("off-day API overrides and permission boundaries", () => {
  it.each([true, false, null])("stores off=%s as a closed/open/automatic override with an audit", async (off) => {
    mocks.offDays = { weekly: [2], days: [date], openDays: [] };
    const response = await PUT(request({ date, off }), context);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.days).toEqual(off === true ? [date] : []);
    expect(data.openDays).toEqual(off === false ? [date] : []);
    expect(data.weekly).toEqual([2]);
    expect(db.systemSetting.upsert.mock.calls[0][0].where).toEqual({ businessId_key: { businessId: "shop-1", key: "off_days" } });
    expect(mocks.audit).toHaveBeenCalledWith(db, expect.objectContaining({ businessId: "shop-1", userId: "owner-1", resourceId: "off_days", after: { date, off } }));
  });

  it("a weekly-only update preserves existing explicit date overrides", async () => {
    mocks.offDays = { weekly: [], days: ["2026-11-23"], openDays: [date] };
    const response = await PUT(request({ weekly: [2, 2, 0] }), context);
    expect((await response.json()).data).toEqual({ weekly: [0, 2], days: ["2026-11-23"], openDays: [date] });
  });

  it.each([{}, { date }, { off: true }, { date: "2026-02-30", off: true }, { date: "2026-13-01", off: false }, { weekly: [7] }])("rejects malformed override %j before any mutation", async (body) => {
    expect((await PUT(request(body), context)).status).toBe(422);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.systemSetting.upsert).not.toHaveBeenCalled();
  });

  it("a report viewer can read but cannot write calendar settings", async () => {
    mocks.auth.mockResolvedValue({ id: "staff-1", businessId: "shop-1", permissions: ["report.view"] });
    expect((await GET(new NextRequest("http://localhost/api/v1/reports/off-days"), context)).status).toBe(200);
    expect((await PUT(request({ date, off: false }), context)).status).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("calendar UI language preservation", () => {
  it("provides every new calendar label/help string in Thai and Burmese using the existing account language", () => {
    const text = fs.readFileSync(path.resolve(import.meta.dirname, "../src/app/(app)/reports/page.tsx"), "utf8");
    const source = ts.createSourceFile("page.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const copies: Record<string, Record<string, string>> = {};
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === "CALENDAR_COPY" && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
        for (const language of node.initializer.properties) {
          if (!ts.isPropertyAssignment(language) || !ts.isObjectLiteralExpression(language.initializer)) continue;
          const values: Record<string, string> = {};
          for (const value of language.initializer.properties) {
            if (ts.isPropertyAssignment(value) && ts.isStringLiteral(value.initializer)) values[value.name.getText(source)] = value.initializer.text;
          }
          copies[language.name.getText(source)] = values;
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(Object.keys(copies.en)).toHaveLength(10);
    for (const [language, script] of [["th", /[\u0E00-\u0E7F]/], ["mm", /[\u1000-\u109F]/]] as const) {
      expect(Object.keys(copies[language])).toEqual(Object.keys(copies.en));
      for (const value of Object.values(copies[language])) expect(value).toMatch(script);
    }
    expect(text.match(/CALENDAR_COPY\[useLanguage\(\)\]/g)).toHaveLength(3);
    expect(text).toContain("<p data-no-i18n");
  });
});
