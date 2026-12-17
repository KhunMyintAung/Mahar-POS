import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => {
  const db = {
    $transaction: vi.fn(),
    systemSetting: { findUnique: vi.fn() },
    business: { findUnique: vi.fn() },
    repairJob: { create: vi.fn(), update: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    wallet: { findMany: vi.fn() },
    walletLedgerEntry: { aggregate: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    pawnInterestCreditApplication: { aggregate: vi.fn(), groupBy: vi.fn() },
    sale: { aggregate: vi.fn(), findMany: vi.fn() },
    saleLine: { findMany: vi.fn() },
    billerTxn: { aggregate: vi.fn(), findMany: vi.fn() },
    incomeExpense: { aggregate: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
    category: { findMany: vi.fn() },
    purchase: { aggregate: vi.fn() },
    receivable: { aggregate: vi.fn() },
    receivablePayment: { aggregate: vi.fn() },
    payable: { aggregate: vi.fn() },
    payablePayment: { aggregate: vi.fn() },
    clientOp: { findUnique: vi.fn(), create: vi.fn() },
  };
  return { db, postLedger: vi.fn(), audit: vi.fn(), nextNumber: vi.fn(), getAuthUser: vi.fn(), currency: "MMK", shopCategory: "MOBILE_SHOP" };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/services/walletService", () => ({ postLedger: mocks.postLedger }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/sequence", () => ({ nextNumber: mocks.nextNumber }));
vi.mock("@/services/currencyService", () => ({ businessCurrency: async () => mocks.currency }));
vi.mock("@/lib/moduleAccess", () => ({ loadModuleAccess: async () => ({ category: mocks.shopCategory, features: { pos: true, repair: true, biller: true } }) }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/auth")>(),
  getAuthUser: mocks.getAuthUser,
}));
vi.mock("@/lib/shopZone", () => ({ inShopZone: (_id: string, fn: () => unknown) => fn() }));
vi.mock("@/lib/telegramNotify", () => ({ notifyAuditFeed: vi.fn(), repairStatusNotice: vi.fn(() => "paid"), repairNewNotice: vi.fn(() => "new") }));
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return { ...actual, after: () => {} };
});

import { countsRepairJobParts, repairFinancialTotals, repairJobPartsExpense } from "@/lib/repairAccounting";
import { normalizeCostItems } from "@/lib/repairCostItems";
import { setShopZone } from "@/lib/dates";
import { createRepairJob, deleteRepairJob, payRepairBalance, updateRepairDetails, updateRepairStatus } from "@/services/repairService";
import { computeDayIncome, computeDaySummary } from "@/services/summaryService";
import { buildReport, REPAIR_PARTS_LABEL } from "@/services/reportService";
import { GET as fullReport } from "@/app/api/v1/reports/full/route";
import { GET as csvReport } from "@/app/api/v1/reports/csv/route";
import { GET as xlsxReport } from "@/app/api/v1/reports/xlsx/route";
import { serviceEntriesOn } from "@/services/repairProfitService";
import { PATCH as detailsPatch } from "@/app/api/v1/repairs/[id]/details/route";
import { POST as payPost } from "@/app/api/v1/repairs/[id]/pay/route";
import { PATCH as statusPatch } from "@/app/api/v1/repairs/[id]/route";
import { GET as dailyGet } from "@/app/api/v1/repairs/daily/route";
import { GET as dashboardGet } from "@/app/api/v1/dashboard/summary/route";

const db = mocks.db;
const base = { businessId: "business-1", userId: "user-1", jobId: "job-1" };
const date = "2026-11-25";
const at = new Date("2026-11-25T04:00:00Z");
const costs = normalizeCostItems([{ id: "screen", name: "Screen", amount: "12000" }, { id: "labor", name: "Labor", amount: "3000" }]);
const job = (over: Record<string, unknown> = {}) => ({
  id: "job-1", jobNo: "MS0001", businessId: base.businessId, branchId: "branch-1",
  status: "DONE", serialId: null, deletedAt: null, deviceBrand: "iPhone", deviceModel: "11",
  customerName: "Customer", technicianName: "Tech", estimatedCost: 50_000_00n,
  finalCost: 50_000_00n, partsCost: 15_000_00n, costItems: costs,
  depositAmount: 5_000_00n, paidAmount: 5_000_00n,
  notes: null, technicianId: null, completedAt: at, deliveredAt: null, cannotRepair: false,
  ...over,
});
const flow = (money: "record" | "job", parts: "job" | "stock" = "job") => {
  db.systemSetting.findUnique.mockImplementation(async ({ where }) => where.businessId_key.key === "repair_flow" ? { value: JSON.stringify({ money, parts }) } : null);
};
const ledgerEntry = (direction: "DEBIT" | "CREDIT", amount: bigint, refType = "REPAIR_PAYMENT") => ({
  id: "entry-1", walletId: "wallet-1", businessId: base.businessId, direction, amount,
  refType, refId: "job-1", createdAt: at, wallet: { currency: "MMK" },
});
const categories = [
  { name: "Daily Service Income", systemKey: "DAILY_SERVICE", type: "INCOME" },
  { name: "Daily Service Expense", systemKey: "DAILY_SERVICE", type: "EXPENSE" },
];
const entry = (type: "INCOME" | "EXPENSE", amount: bigint, purchaseId: string | null = null) => ({
  type, amount, categoryName: type === "INCOME" ? "Daily Service Income" : "Daily Service Expense",
  date, billerTxnId: null, purchaseId, fromPurchaseId: null,
});
const request = (body: unknown) => new NextRequest("http://localhost/api/v1/repairs/job-1/details", { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.currency = "MMK";
  mocks.shopCategory = "MOBILE_SHOP";
  setShopZone("Asia/Yangon");
  flow("record");
  mocks.postLedger.mockResolvedValue({});
  mocks.audit.mockResolvedValue(undefined);
  mocks.nextNumber.mockResolvedValue("MS0002");
  mocks.getAuthUser.mockResolvedValue({ id: "user-1", businessId: "business-1", permissions: ["repair.update", "repair.view", "report.view"] });
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.business.findUnique.mockResolvedValue({ name: "Mahar Shwe", timezone: "Asia/Yangon" });
  db.repairJob.findFirst.mockResolvedValue(job());
  db.repairJob.create.mockImplementation(async ({ data }) => ({ ...job(), ...data }));
  db.repairJob.update.mockImplementation(async ({ data }) => ({ ...job(), ...data }));
  db.repairJob.findMany.mockResolvedValue([job({ paidAmount: 50_000_00n })]);
  db.repairJob.count.mockResolvedValue(0);
  db.wallet.findMany.mockResolvedValue([{ id: "wallet-1", name: "Cash", currency: "MMK", currentBalance: 100_000_00n, minBalance: 0n }]);
  db.walletLedgerEntry.findMany.mockResolvedValue([]);
  db.walletLedgerEntry.groupBy.mockResolvedValue([]);
  db.walletLedgerEntry.aggregate.mockResolvedValue({ _sum: { amount: 0n } });
  db.pawnInterestCreditApplication.aggregate.mockResolvedValue({ _sum: { amount: 0n } });
  db.pawnInterestCreditApplication.groupBy.mockResolvedValue([]);
  db.sale.findMany.mockResolvedValue([]);
  db.sale.aggregate.mockResolvedValue({ _sum: { total: 0n } });
  db.saleLine.findMany.mockResolvedValue([]);
  db.billerTxn.findMany.mockResolvedValue([]);
  db.billerTxn.aggregate.mockResolvedValue({ _sum: { cashAmount: 0n } });
  db.category.findMany.mockResolvedValue(categories);
  db.incomeExpense.findMany.mockResolvedValue([]);
  db.incomeExpense.groupBy.mockResolvedValue([]);
  db.incomeExpense.aggregate.mockResolvedValue({ _sum: { amount: 0n }, _min: { date: null } });
  db.purchase.aggregate.mockResolvedValue({ _sum: { total: 0n }, _count: 0 });
  for (const model of [db.receivable, db.receivablePayment, db.payable, db.payablePayment]) {
    model.aggregate.mockResolvedValue({ _sum: { originalAmount: 0n, amount: 0n, remainingAmount: 0n } });
  }
  db.clientOp.findUnique.mockResolvedValue(null);
});

describe("record-only repair job money and costs", () => {
  it.each([undefined, "wallet-1"])("keeps the deposit internal even if wallet %s was sent", async (depositWalletId) => {
    const made = await createRepairJob(db as never, { businessId: base.businessId, branchId: "branch-1", userId: base.userId, deviceBrand: "iPhone", deviceModel: "11", problem: "Screen", estimatedCost: 50_000_00n, depositAmount: 5_000_00n, depositWalletId, receivedAt: at });
    expect(made.depositAmount).toBe(5_000_00n);
    expect(made.paidAmount).toBe(5_000_00n);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it.each([undefined, "wallet-1"])("settles the full job without posting to wallet %s", async (walletId) => {
    const paid = await payRepairBalance(db as never, { ...base, costItems: costs, walletId, at });
    expect(paid.paidAmount).toBe(50_000_00n);
    expect(paid.partsCost).toBe(15_000_00n);
    expect(paid.finalCost - paid.partsCost).toBe(35_000_00n);
    expect(paid.costItems).toEqual(costs);
    expect(mocks.postLedger).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(db, expect.objectContaining({ after: expect.objectContaining({ recordOnly: true, collected: "0" }) }));
  });

  it("does not post when the stored setting is already an object, the way Settings parses it", async () => {
    db.systemSetting.findUnique.mockImplementation(async ({ where }) => where.businessId_key.key === "repair_flow" ? { value: { money: "record", parts: "stock" } } : null);
    const paid = await payRepairBalance(db as never, { ...base, walletId: "wallet-1", at });
    expect(paid.paidAmount).toBe(50_000_00n);
    expect(mocks.postLedger).not.toHaveBeenCalled();
    await updateRepairStatus(db as never, { ...base, status: "DELIVERED", walletId: "wallet-1", at });
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("delivers and retains job status, amounts and costs without a wallet", async () => {
    const delivered = await updateRepairStatus(db as never, { ...base, status: "DELIVERED", costItems: costs, at });
    expect(delivered.status).toBe("DELIVERED");
    expect(delivered.paidAmount).toBe(delivered.finalCost);
    expect(delivered.partsCost).toBe(15_000_00n);
    expect(delivered.deliveredAt).toEqual(at);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("a record-only cost correction or status update does not move money", async () => {
    const updated = await updateRepairStatus(db as never, { ...base, status: "DONE", costItems: [], walletId: "wallet-1" });
    expect(updated.partsCost).toBe(0n);
    expect(updated.costItems).toEqual([]);
    expect(updated.paidAmount).toBe(5_000_00n);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it.each(["record", "job"] as const)("cost details in %s mode replace the whole list and never post money", async (mode) => {
    flow(mode);
    const updated = await updateRepairDetails(db as never, { ...base, details: { partsCost: 999n, costItems: [costs[0]] } });
    expect(updated.partsCost).toBe(12_000_00n);
    expect(updated.costItems).toEqual([costs[0]]);
    expect(updated.finalCost).toBe(50_000_00n);
    expect(updated.paidAmount).toBe(5_000_00n);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("an omitted cost list retains the stored lines and total", async () => {
    const updated = await updateRepairDetails(db as never, { ...base, details: { customerPhone: "091234567" } });
    expect(updated.partsCost).toBe(15_000_00n);
    expect(updated.costItems).toEqual(costs);
    expect(db.repairJob.update.mock.calls[0][0].data).not.toHaveProperty("partsCost");
  });

  it("an empty detail list clears cost and identical lines do not create an audit", async () => {
    await updateRepairDetails(db as never, { ...base, details: { costItems: costs.map((line) => ({ ...line })) } });
    expect(db.repairJob.update).not.toHaveBeenCalled();
    const updated = await updateRepairDetails(db as never, { ...base, details: { costItems: [] } });
    expect(updated.partsCost).toBe(0n);
    expect(updated.costItems).toEqual([]);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("negative detail costs are rejected before any mutation", async () => {
    await expect(updateRepairDetails(db as never, { ...base, details: { partsCost: -1n } })).rejects.toThrow("Amounts cannot be negative");
    expect(db.repairJob.update).not.toHaveBeenCalled();
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("deleting a pure record creates no wallet postings", async () => {
    const result = await deleteRepairJob(db as never, base);
    expect(result.reversed).toBe(0);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("a deletion still reverses evidenced historical linked money after switching mode", async () => {
    db.walletLedgerEntry.findMany.mockResolvedValue([ledgerEntry("DEBIT", 5_000_00n, "REPAIR_DEPOSIT")]);
    const result = await deleteRepairJob(db as never, base);
    expect(result.reversed).toBe(1);
    expect(mocks.postLedger).toHaveBeenCalledWith(db, expect.objectContaining({ direction: "CREDIT", amount: 5_000_00n, refType: "REPAIR_DEPOSIT", refId: "job-1" }));
  });
});

describe("linked repair mode is preserved", () => {
  beforeEach(() => flow("job"));
  it("requires a wallet for a nonzero balance", async () => {
    await expect(payRepairBalance(db as never, base)).rejects.toThrow("Choose the wallet");
    await expect(updateRepairStatus(db as never, { ...base, status: "DELIVERED" })).rejects.toThrow("Choose the wallet");
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
  it("posts just the outstanding balance and dates it at the actual offline payment time", async () => {
    await payRepairBalance(db as never, { ...base, walletId: "wallet-1", at });
    expect(mocks.postLedger).toHaveBeenCalledTimes(1);
    expect(mocks.postLedger).toHaveBeenCalledWith(db, expect.objectContaining({ direction: "DEBIT", amount: 45_000_00n, refType: "REPAIR_PAYMENT", createdAt: at }));
  });
  it("does not collect again when an already-paid phone is delivered", async () => {
    db.repairJob.findFirst.mockResolvedValue(job({ paidAmount: 50_000_00n }));
    await updateRepairStatus(db as never, { ...base, status: "DELIVERED", walletId: "wallet-1", at });
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
  it("posts a linked intake deposit once", async () => {
    await createRepairJob(db as never, { businessId: base.businessId, branchId: "branch-1", userId: base.userId, deviceBrand: "iPhone", deviceModel: "11", problem: "Screen", estimatedCost: 50_000_00n, depositAmount: 5_000_00n, depositWalletId: "wallet-1", receivedAt: at });
    expect(mocks.postLedger).toHaveBeenCalledTimes(1);
    expect(mocks.postLedger).toHaveBeenCalledWith(db, expect.objectContaining({ amount: 5_000_00n, refType: "REPAIR_DEPOSIT", createdAt: at }));
  });
});

const payRequest = (body: unknown) => new NextRequest("http://localhost/api/v1/repairs/job-1/pay", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const statusRequest = (body: unknown) => new NextRequest("http://localhost/api/v1/repairs/job-1", { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const params = { params: Promise.resolve({ id: "job-1" }) };

describe("Mark as paid API", () => {
  it("record-only Paid keeps the fee and writes no wallet repair payment", async () => {
    const response = await payPost(payRequest({ walletId: "wallet-1", finalCost: "50000" }), params);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.paidAmount).toBe("5000000");
    expect(data.finalCost).toBe("5000000");
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("record-only hand-back writes no wallet repair payment", async () => {
    const response = await statusPatch(statusRequest({ status: "DELIVERED", finalCost: "50000", walletId: "wallet-1" }), params);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.status).toBe("DELIVERED");
    expect(data.paidAmount).toBe("5000000");
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("job-money Paid still writes the outstanding repair payment", async () => {
    flow("job");
    mocks.getAuthUser.mockResolvedValue({ id: "user-1", businessId: "business-1", permissions: ["repair.update", "repair.view", "wallet.view"] });
    const response = await payPost(payRequest({ walletId: "wallet-1" }), params);
    expect(response.status).toBe(200);
    expect(mocks.postLedger).toHaveBeenCalledTimes(1);
    expect(mocks.postLedger).toHaveBeenCalledWith(db, expect.objectContaining({ direction: "DEBIT", amount: 45_000_00n, refType: "REPAIR_PAYMENT", walletId: "wallet-1" }));
  });
});

describe("repair details API", () => {
  it("keeps direct repair requests out of Mini Mart even for an owner", async () => {
    mocks.shopCategory = "MINI_MART";
    const params = { params: Promise.resolve({ id: base.jobId }) };
    const response = await detailsPatch(request({}), params);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Repairs are unavailable for Mini Mart shops" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("normalizes every cost line to minor units, with no wallet permission needed", async () => {
    const response = await detailsPatch(request({ costItems: [{ id: "screen", name: " Screen ", amount: "12000" }, { id: "labor", name: "Labor", amount: "3000" }], partsCost: "99999" }), { params: Promise.resolve({ id: "job-1" }) });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.costItems).toEqual(costs);
    expect(data.partsCost).toBe("1500000");
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
  it.each([{ costItems: [{ name: "", amount: "1" }] }, { costItems: [{ name: "Part", amount: "-1" }] }, { partsCost: "-1" }, { costItems: Array.from({ length: 41 }, () => ({ name: "Part", amount: "1" })) }])("rejects invalid cost details without mutation", async (body) => {
    const response = await detailsPatch(request(body), { params: Promise.resolve({ id: "job-1" }) });
    expect(response.status).toBe(422);
    expect(db.repairJob.update).not.toHaveBeenCalled();
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
  it("retains offline idempotency for a repeated cost correction", async () => {
    db.clientOp.findUnique.mockResolvedValue({ businessId: base.businessId, refId: "job-1" });
    const response = await detailsPatch(request({ costItems: [], offline: { clientRef: "repair-cost-once", at: at.toISOString() } }), { params: Promise.resolve({ id: "job-1" }) });
    expect(response.status).toBe(200);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
});

describe("main financial accounting and real history", () => {
  it.each([fullReport, csvReport, xlsxReport])("rejects a report outside the viewer's branch scope", async (handler) => {
    db.business.findUnique.mockResolvedValue({ proUntil: new Date("2099-01-01") });
    mocks.getAuthUser.mockResolvedValue({
      id: "user-1", businessId: base.businessId, allBranches: false, branchIds: ["branch-1"], permissions: ["report.view", "report.export"],
    });
    const response = await handler(new NextRequest("http://localhost/api/v1/reports?branchId=branch-2"), { params: Promise.resolve({}) });
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe("No access to this branch");
    expect(db.sale.findMany).not.toHaveBeenCalled();
  });

  it("uses recorded biller profit once, without rounding its cost to whole thousands", async () => {
    db.billerTxn.findMany.mockResolvedValue([{
      id: "biller-sale", kind: "SALE", cashAmount: 5_000_00n, profit: 365_00n,
      createdAt: at, biller: { type: "ELOAD" },
    }]);
    db.incomeExpense.findMany.mockResolvedValue([{
      ...entry("INCOME", 365_00n), categoryName: "Bill Profit", billerTxnId: "biller-sale",
    }]);
    const report = await buildReport(base.businessId, date, date);
    expect(report.totals).toMatchObject({
      totalIncome: 5_000_00n, topupCost: 4_635_00n, netProfit: 365_00n,
    });
    expect(report.otherIncomeBy.Total).toEqual([{ label: "Bill Profit", amount: 365_00n }]);
    expect(db.billerTxn.findMany.mock.calls[0][0].where.biller).toEqual({ currency: "MMK" });
  });

  it("downloads a standard Excel workbook for an authorized report viewer", async () => {
    db.business.findUnique.mockResolvedValue({ proUntil: new Date("2099-01-01") });
    mocks.getAuthUser.mockResolvedValue({
      id: "user-1", businessId: base.businessId, allBranches: false, branchIds: ["branch-1"], permissions: ["report.export"],
    });
    const response = await xlsxReport(new NextRequest(`http://localhost/api/v1/reports/xlsx?period=day&date=${date}&format=standard`), { params: Promise.resolve({}) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="standard-report-${date}.xlsx"`);
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
  });

  it.each([
    ["record", "job", false], ["record", "stock", false], ["job", "stock", false], ["job", "job", true],
  ] as const)("only %s money / %s parts has extra job cost: %s", (money, parts, counted) => {
    expect(countsRepairJobParts({ money, parts })).toBe(counted);
    expect(repairJobPartsExpense({ money, parts }, 15_000_00n)).toBe(counted ? 15_000_00n : 0n);
  });

  it("record-only costs stay internal while real income and expenses count once", () => {
    expect(repairFinancialTotals({ money: "record", parts: "job" }, { collected: 0n, dailyIncome: 50_000_00n, dailyExpense: 15_000_00n, jobParts: 15_000_00n })).toEqual({ income: 50_000_00n, parts: 0n, expense: 15_000_00n, profit: 35_000_00n });
  });

  it("keeps genuine linked refunds and actual record-only daily expenses", () => {
    expect(repairFinancialTotals({ money: "job", parts: "stock" }, { collected: -15_000_00n, dailyIncome: 0n, dailyExpense: 0n, jobParts: 15_000_00n }).profit).toBe(-15_000_00n);
    expect(repairFinancialTotals({ money: "record", parts: "stock" }, { collected: 0n, dailyIncome: 0n, dailyExpense: 15_000_00n, jobParts: 15_000_00n }).profit).toBe(-15_000_00n);
  });

  it("day income ignores job charge/paid fields and counts only manual repair income once", async () => {
    db.incomeExpense.groupBy.mockResolvedValue([{ categoryName: "Daily Service Income", _sum: { amount: 50_000_00n } }]);
    const income = await computeDayIncome(db as never, base.businessId, date, ["branch-1"]);
    expect(income.service).toBe(50_000_00n);
    expect(income.total).toBe(50_000_00n);
    expect(db.repairJob.findMany).not.toHaveBeenCalled();
    expect(db.walletLedgerEntry.aggregate.mock.calls[0][0].where).toMatchObject({ businessId: base.businessId, branchId: { in: ["branch-1"] }, wallet: { currency: "MMK" } });
  });

  it("linked-mode day income preserves actual repair credits and negatives", async () => {
    flow("job", "stock");
    db.walletLedgerEntry.aggregate.mockImplementation(async ({ where }) => ({ _sum: { amount: where.direction === "CREDIT" ? 15_000_00n : 0n } }));
    const income = await computeDayIncome(db as never, base.businessId, date);
    expect(income.service).toBe(-15_000_00n);
    expect(income.lines).toContainEqual({ label: "Service / repair", amount: -15_000_00n });
  });

  it("wallet day summary retains all actual postings without querying internal jobs", async () => {
    db.walletLedgerEntry.findMany.mockResolvedValue([ledgerEntry("DEBIT", 50_000_00n, "INCOME"), ledgerEntry("CREDIT", 15_000_00n, "EXPENSE")]);
    const summary = await computeDaySummary(db as never, base.businessId, date);
    expect(summary.general.netCashMovement).toBe(35_000_00n);
    expect(summary.wallets.totalMmk).toBe(100_000_00n);
    expect(db.repairJob.findMany).not.toHaveBeenCalled();
  });

  it("daily financial totals include ledger net with shop currency, date and branch filters", async () => {
    mocks.currency = "THB";
    setShopZone("Asia/Bangkok");
    db.walletLedgerEntry.aggregate.mockImplementation(async ({ where }) => ({ _sum: { amount: where.direction === "DEBIT" ? 50_000_00n : 5_000_00n } }));
    const entries = await serviceEntriesOn(base.businessId, date, ["branch-1"]);
    expect(entries.collected).toBe(45_000_00n);
    expect(db.walletLedgerEntry.aggregate.mock.calls[0][0].where).toMatchObject({ businessId: base.businessId, branchId: { in: ["branch-1"] }, wallet: { currency: "THB" }, createdAt: { gte: new Date("2026-11-24T17:00:00Z"), lt: new Date("2026-11-25T17:00:00Z") } });
  });

  it("daily repair profit uses collection net, not whole job charges plus the same daily money", async () => {
    db.walletLedgerEntry.groupBy.mockResolvedValue([{ refId: "job-1", _max: { createdAt: at } }]);
    db.incomeExpense.aggregate.mockImplementation(async ({ where }) => ({ _sum: { amount: where.type === "INCOME" ? 50_000_00n : 15_000_00n } }));
    const response = await dailyGet(new NextRequest(`http://localhost/api/v1/repairs/daily?date=${date}`), { params: Promise.resolve({}) });
    const { data } = await response.json();
    expect(data.total.parts).toBe("1500000"); // Internal job cost/profit is not zeroed.
    expect(data.total.profit).toBe("3500000");
    expect(data.day.income).toBe("5000000");
    expect(data.day.parts).toBe("0");
    expect(data.day.profit).toBe("3500000");
  });

  it.each(["record", "job"] as const)("main report keeps real service costs and ledger cash in %s mode", async (money) => {
    flow(money);
    db.walletLedgerEntry.findMany.mockResolvedValue([ledgerEntry("DEBIT", 5_000_00n)]);
    db.walletLedgerEntry.groupBy.mockImplementation(async ({ by }) => by.includes("refId") ? [{ refId: "job-1", _max: { createdAt: at } }] : []);
    db.incomeExpense.findMany.mockResolvedValue([entry("INCOME", 50_000_00n), entry("EXPENSE", 15_000_00n), entry("EXPENSE", 2_000_00n, "purchase-1")]);
    const report = await buildReport(base.businessId, date, date, ["branch-1"]);
    expect(report.totals.service).toBe(money === "record" ? 50_000_00n : 55_000_00n);
    expect(report.totals.expService).toBe(money === "record" ? 17_000_00n : 32_000_00n);
    expect(report.totals.netCash).toBe(5_000_00n);
    expect(db.repairJob.count.mock.calls).toHaveLength(4);
    for (const [args] of db.repairJob.count.mock.calls) {
      expect(args.where).toMatchObject({ branchId: { in: ["branch-1"] } });
    }
    expect(report.expenseByCategory.some((c) => c.name === REPAIR_PARTS_LABEL)).toBe(money === "job");
    if (money === "job") {
      expect(report.serviceBy.Total).toContainEqual(expect.objectContaining({ amount: 5_000_00n }));
      expect(db.repairJob.findMany.mock.calls[0][0].where.businessId).toBe(base.businessId);
    } else {
      expect(report.serviceBy.Total).not.toContainEqual(expect.objectContaining({ amount: 5_000_00n }));
      expect(db.repairJob.findMany).not.toHaveBeenCalled();
    }
    expect(db.walletLedgerEntry.groupBy.mock.calls.some(([args]) => args.by.includes("refId"))).toBe(money === "job");
  });

  it("a linked-mode report still shows a genuine negative service refund", async () => {
    flow("job", "stock");
    db.walletLedgerEntry.findMany.mockResolvedValue([ledgerEntry("CREDIT", 15_000_00n)]);
    const report = await buildReport(base.businessId, date, date);
    expect(report.totals.service).toBe(-15_000_00n);
    expect(report.totals.netCash).toBe(-15_000_00n);
    expect(report.sections.find((s) => s.section === "service")?.profit).toBe(-15_000_00n);
  });

  it.each(["record", "job"] as const)("Nov29 legacy refunds leave 319,000 daily service income correct in %s mode", async (money) => {
    flow(money, "stock");
    const reportDate = "2026-11-29";
    const dayAt = new Date("2026-11-29T10:30:00Z");
    const ledger = [ledgerEntry("DEBIT", 100_000_00n), ledgerEntry("DEBIT", 80_000_00n), ledgerEntry("CREDIT", 100_000_00n), ledgerEntry("CREDIT", 15_000_00n), ledgerEntry("CREDIT", 80_000_00n), ledgerEntry("DEBIT", 319_000_00n, "INCOME")].map((l) => ({ ...l, createdAt: dayAt }));
    db.walletLedgerEntry.findMany.mockResolvedValue(ledger);
    db.walletLedgerEntry.aggregate.mockImplementation(async ({ where }) => ({ _sum: { amount: where.refType === "PAWN_INTEREST" ? 0n : where.direction === "DEBIT" ? 180_000_00n : 195_000_00n } }));
    db.incomeExpense.groupBy.mockResolvedValue([{ categoryName: "Daily Service Income", _sum: { amount: 319_000_00n } }]);
    db.incomeExpense.findMany.mockResolvedValue([{ ...entry("INCOME", 319_000_00n), date: reportDate }]);
    const expected = money === "record" ? 319_000_00n : 304_000_00n;
    const income = await computeDayIncome(db as never, base.businessId, reportDate);
    const report = await buildReport(base.businessId, reportDate, reportDate);
    expect(income.service).toBe(expected);
    expect(report.totals.service).toBe(expected);
    expect(repairFinancialTotals({ money, parts: "stock" }, { collected: -15_000_00n, dailyIncome: 319_000_00n, dailyExpense: 0n, jobParts: 0n }).income).toBe(expected);
    expect(report.totals.netCash).toBe(304_000_00n); // Wallet history is not fabricated or hidden.
    expect(report.serviceBy.Total.filter((l) => l.label.includes("Payment"))).toHaveLength(money === "record" ? 0 : 5);
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it.each(["record", "job"] as const)("dashboard financial service agrees with daily income in %s mode", async (money) => {
    db.systemSetting.findUnique.mockImplementation(async ({ where }) => ({ value: JSON.stringify(where.businessId_key.key === "modules" ? { miniMartEnabled: false } : { money, parts: "stock" }) }));
    mocks.getAuthUser.mockResolvedValue({ id: "user-1", businessId: base.businessId, allBranches: true, permissions: ["dashboard.view", "report.view"] });
    db.walletLedgerEntry.aggregate.mockImplementation(async ({ where }) => ({ _sum: { amount: where.refType === "PAWN_INTEREST" ? 0n : where.direction === "DEBIT" ? 180_000_00n : 195_000_00n } }));
    db.incomeExpense.groupBy.mockImplementation(async ({ where }) => [{ categoryName: where.type === "INCOME" ? "Daily Service Income" : "Daily Service Expense", _sum: { amount: where.type === "INCOME" ? 319_000_00n : 20_000_00n } }]);
    const response = await dashboardGet(new NextRequest("http://localhost/api/v1/dashboard/summary?date=2026-11-29"), { params: Promise.resolve({}) });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    const expected = money === "record" ? 319_000_00n : 304_000_00n;
    expect(data.income.service).toBe(expected.toString());
    expect(data.service.charge).toBe(expected.toString());
    expect(data.service.expense).toBe("2000000");
    expect(data.service.profit).toBe((expected - 20_000_00n).toString());
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });

  it("counts pawn principal in cash movement and only pawn interest in other income", async () => {
    const reportDate = "2026-11-29";
    const createdAt = new Date("2026-11-29T10:30:00Z");
    db.walletLedgerEntry.findMany.mockResolvedValue([
      { ...ledgerEntry("CREDIT", 200_000_00n, "PAWN_ADVANCE"), createdAt },
      { ...ledgerEntry("DEBIT", 200_000_00n, "PAWN_REDEMPTION"), createdAt },
      { ...ledgerEntry("DEBIT", 10_000_00n, "PAWN_INTEREST"), createdAt, walletId: "archived-wallet" },
      { ...ledgerEntry("DEBIT", 500_00n, "PAWN_INTEREST"), createdAt, wallet: { currency: "THB" } },
    ]);
    db.walletLedgerEntry.groupBy.mockResolvedValue([{ direction: "DEBIT", _sum: { amount: 10_000_00n } }]);

    const [daily, report] = await Promise.all([computeDayIncome(db as never, base.businessId, reportDate), buildReport(base.businessId, reportDate, reportDate)]);
    expect(daily.other).toBe(10_000_00n);
    expect(report.totals).toMatchObject({ otherIncome: 10_000_00n, cashIn: 210_000_00n, cashOut: 200_000_00n });
    expect(report.otherIncomeBy.Total).toContainEqual({ label: "Pawn interest", amount: 10_000_00n });
  });

  it("counts advance interest as cash and recognizes only interest used or refunded", async () => {
    db.walletLedgerEntry.findMany.mockResolvedValue([
      ledgerEntry("DEBIT", 25_000_00n, "PAWN_INTEREST_CREDIT"),
      ledgerEntry("CREDIT", 5_000_00n, "PAWN_INTEREST_CREDIT"),
      ledgerEntry("DEBIT", 8_000_00n, "PAWN_INTEREST"),
      ledgerEntry("CREDIT", 3_000_00n, "PAWN_INTEREST"),
    ]);
    db.walletLedgerEntry.groupBy.mockResolvedValue([
      { direction: "DEBIT", _sum: { amount: 8_000_00n } },
      { direction: "CREDIT", _sum: { amount: 3_000_00n } },
    ]);
    db.pawnInterestCreditApplication.groupBy.mockResolvedValue([{ date, _sum: { amount: 20_000_00n } }]);
    db.pawnInterestCreditApplication.aggregate.mockResolvedValue({ _sum: { amount: 20_000_00n } });
    const [daily, report] = await Promise.all([computeDayIncome(db as never, base.businessId, date), buildReport(base.businessId, date, date)]);
    expect(daily.other).toBe(25_000_00n);
    expect(report.totals).toMatchObject({ otherIncome: 25_000_00n, cashIn: 33_000_00n, cashOut: 8_000_00n });
  });
});

describe("legacy repair detail totals preserve itemized printing", () => {
  it("does not silently change a cost total while keeping inconsistent printed lines", async () => {
    await expect(updateRepairDetails(db as never, { ...base, details: { partsCost: 20_000_00n } })).rejects.toThrow("Edit the cost items to change their total");
    expect(db.repairJob.update).not.toHaveBeenCalled();
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
  it("allows a legacy total-only correction on an unitemized job without posting money", async () => {
    db.repairJob.findFirst.mockResolvedValue(job({ costItems: [] }));
    const updated = await updateRepairDetails(db as never, { ...base, details: { partsCost: 20_000_00n } });
    expect(updated.partsCost).toBe(20_000_00n);
    expect(db.repairJob.update.mock.calls[0][0].data).not.toHaveProperty("costItems");
    expect(mocks.postLedger).not.toHaveBeenCalled();
  });
});
