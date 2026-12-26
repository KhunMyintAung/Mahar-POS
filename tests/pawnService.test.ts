import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/auth";
import { PrismaPGlite } from "@/device/pgliteAdapter";
import { PrismaClient } from "@/generated/device-prisma";
import { DEFAULT_PAWN_TERMS, PAWN_SETTINGS_KEY } from "@/lib/pawnTerms";
import { moduleSettingForCategory } from "@/lib/modules";
import { pawnImportTemplate } from "@/lib/pawnImport";
import { prisma } from "@/lib/prisma";

const test = vi.hoisted(() => ({ client: null as unknown as PrismaClient, today: "2026-12-13" }));
vi.mock("@/lib/prisma", () => ({ get prisma() { return test.client; } }));
vi.mock("@/lib/dates", async (original) => ({ ...await original<typeof import("@/lib/dates")>(), todayBusinessDate: () => test.today }));

import { acceptPawn, changePawn, editPawn } from "@/services/pawnService";
import { buildPawnReport } from "@/services/pawnReportService";
import { importPawnOpenings } from "@/services/pawnImportService";
import { loadPawnSettings, requireEnabledPawnTerms } from "@/services/pawnSettingsService";
import { listPawnTransactions } from "@/services/pawnTransactionService";
import { importPawnStock, listPawnStock } from "@/services/pawnStockService";
import { undoAuditEntry } from "@/services/auditUndoService";

const actor: AuthUser = {
  id: "owner", businessId: "pawnbroker", roleName: "Owner", name: "Owner", username: "owner",
  permissions: ["pawn.manage"], allBranches: false, branchIds: ["counter"], commissionRate: "0",
};
const input = () => ({
  id: randomUUID(), customerName: "Test customer", itemName: "Test phone", condition: "Display has a scratch",
  marketValue: "300000", principal: "200000", walletId: "cash",
});

describe("pawn transactions with an isolated in-memory database", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = await PGlite.create();
    const root = join(process.cwd(), "prisma/migrations");
    for (const entry of readdirSync(root, { withFileTypes: true }).filter((node) => node.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      await pg.exec(readFileSync(join(root, entry.name, "migration.sql"), "utf8"));
    }
    test.client = new PrismaClient({ adapter: new PrismaPGlite(pg) });
    await test.client.business.create({ data: { id: actor.businessId, name: "Test pawn shop", branches: { create: { id: "counter", name: "Counter", code: "C" } } } });
    const role = await test.client.role.create({ data: { businessId: actor.businessId, name: "Owner", permissions: '[]' } });
    await test.client.user.create({ data: { id: actor.id, businessId: actor.businessId, roleId: role.id, name: actor.name, username: actor.username, passwordHash: "test-hash" } });
    await test.client.wallet.create({ data: { id: "cash", businessId: actor.businessId, branchId: "counter", name: "Cash", code: "CASH", currentBalance: 500_000_00n } });
  }, 35_000);

  beforeEach(async () => {
    test.today = "2026-12-13";
    await test.client.walletLedgerEntry.deleteMany();
    await test.client.pawnInterestCreditApplication.deleteMany();
    await test.client.pawn.deleteMany();
    await test.client.systemSetting.deleteMany({ where: { businessId: actor.businessId, key: { in: ["modules", PAWN_SETTINGS_KEY] } } });
    await test.client.wallet.update({ where: { id: "cash" }, data: { currentBalance: 500_000_00n } });
  });

  afterAll(async () => {
    await test.client?.$disconnect();
    await pg?.close();
  });

  it("records the inspected item and posts the advance only once on retry", async () => {
    const form = { ...input(), serial: "abc-001" };
    const pawn = await acceptPawn(actor, form);
    await expect(acceptPawn(actor, form)).resolves.toMatchObject({ id: pawn.id });
    await expect(acceptPawn(actor, { ...form, id: randomUUID() })).rejects.toMatchObject({ status: 409 });
    expect(pawn).toMatchObject({ condition: form.condition, dueDate: "2027-01-13", serial: "ABC-001", status: "ACTIVE" });
    expect(await test.client.walletLedgerEntry.findMany()).toMatchObject([{ refType: "PAWN_ADVANCE", direction: "CREDIT", amount: 200_000_00n }]);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(300_000_00n);
  });

  it("rejects excessive advances and rolls back an unaffordable payout", async () => {
    await expect(acceptPawn(actor, { ...input(), principal: "200000.01" })).rejects.toMatchObject({ status: 422 });
    await test.client.wallet.update({ where: { id: "cash" }, data: { currentBalance: 1n } });
    await expect(acceptPawn(actor, input())).rejects.toMatchObject({ status: 422 });
    expect(await test.client.pawn.count()).toBe(0);
    expect(await test.client.walletLedgerEntry.count()).toBe(0);
  });

  it("keeps a custom redemption deadline and rejects dates before intake", async () => {
    const form = { ...input(), dueDate: "2026-12-20" };
    await expect(acceptPawn(actor, { ...form, dueDate: "2026-12-12" })).rejects.toMatchObject({ status: 422 });
    const pawn = await acceptPawn(actor, form);
    expect(pawn).toMatchObject({ dueDate: form.dueDate });
    test.today = "2026-12-21";
    await expect(acceptPawn(actor, form)).resolves.toMatchObject({ id: pawn.id, dueDate: form.dueDate });
    expect(await test.client.walletLedgerEntry.count()).toBe(1);
  });

  it("moves a legacy stock unit into opening balances with an automatic number, and undoes it atomically", async () => {
    const category = await test.client.itemCategory.create({ data: { businessId: actor.businessId, name: "Pawnshop" } });
    const item = await test.client.item.create({
      data: {
        businessId: actor.businessId, name: "Legacy handset", sku: "LEGACY-1", categoryId: category.id, trackSerial: true,
        stockLevels: { create: { branchId: "counter", quantity: 1 } },
      },
    });
    const unit = await test.client.itemSerial.create({
      data: { itemId: item.id, businessId: actor.businessId, branchId: "counter", imei: "123456789012345" },
    });
    const form = {
      requestId: randomUUID(), branchId: "counter", itemId: item.id, serialId: unit.id,
      customerName: "Test customer", customerPhone: "", condition: "Scratched",
      date: "2026-12-01", dueDate: "2027-01-01", principal: "100000", marketValue: "150000",
      paid: "4000", totalPaid: "4000", credit: "", capitalized: "", renewedFrom: "",
      monthlyRate: "", earlyRate: "", earlyDays: "",
    };
    const report = () => buildPawnReport(actor, "2026-12");
    const undo = (logId: string) => prisma.$transaction((tx) =>
      undoAuditEntry(tx, { businessId: actor.businessId, userId: actor.id, logId, branchIds: actor.branchIds }));
    expect((await listPawnStock(actor, "counter")).items).toMatchObject([{ id: item.id, quantity: 1 }]);
    await expect(importPawnStock({ ...actor, roleName: "Cashier" }, form, DEFAULT_PAWN_TERMS)).rejects.toMatchObject({ status: 403 });
    const moved = await importPawnStock(actor, form, DEFAULT_PAWN_TERMS);
    expect(moved.txnNo).toMatch(/^PWN-\d+$/);
    await expect(importPawnStock(actor, form, DEFAULT_PAWN_TERMS)).resolves.toEqual(moved);
    expect((await listPawnStock(actor, "counter")).items).toEqual([]);
    expect(await test.client.itemSerial.findUniqueOrThrow({ where: { id: unit.id } })).toMatchObject({ status: "REMOVED" });
    expect((await report()).currencies).toMatchObject([{ receivable: 106_000_00n, advanced: 0n, interestCollected: 0n }]);
    await undo(moved.undoId);
    await expect(undo(moved.undoId)).rejects.toMatchObject({ status: 422 });
    expect((await listPawnStock(actor, "counter")).items).toMatchObject([{ id: item.id, quantity: 1, serials: [{ id: unit.id }] }]);
    expect(await test.client.walletLedgerEntry.count()).toBe(0);
    expect(await test.client.pawn.count()).toBe(0);
    const again = await importPawnStock(actor, { ...form, requestId: randomUUID() }, DEFAULT_PAWN_TERMS);
    expect(again.txnNo).not.toEqual(moved.txnNo);
    const pawn = await test.client.pawn.findFirstOrThrow({ where: { txnNo: again.txnNo } });
    await changePawn(actor, pawn.id, { action: "PAY_INTEREST", walletId: "cash", amount: "1000", quotedVersion: pawn.version });
    await expect(undo(again.undoId)).rejects.toMatchObject({ status: 409 });
    expect((await listPawnStock(actor, "counter")).items).toEqual([]);
  });

  it("separates the principal and five-percent interest on day 15", async () => {
    const pawn = await acceptPawn(actor, input());
    test.today = "2026-12-28";
    const redeem = { action: "REDEEM", walletId: "cash", quotedInterest: "1000000" } as const;
    await expect(changePawn(actor, pawn.id, { ...redeem, quotedInterest: "0" })).rejects.toMatchObject({ status: 409 });
    await changePawn(actor, pawn.id, redeem);
    await expect(changePawn(actor, pawn.id, redeem)).rejects.toMatchObject({ status: 409 });
    const ledger = await test.client.walletLedgerEntry.findMany({ orderBy: { refType: "asc" } });
    expect(ledger.map((row) => [row.refType, row.amount])).toEqual([
      ["PAWN_ADVANCE", 200_000_00n], ["PAWN_INTEREST", 10_000_00n], ["PAWN_REDEMPTION", 200_000_00n],
    ]);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(510_000_00n);
  });

  it("discounts interest at redemption and records only what was collected", async () => {
    const pawn = await acceptPawn(actor, input());
    test.today = "2026-12-28";
    const redeem = { action: "REDEEM", walletId: "cash", quotedInterest: "1000000" } as const;
    const done = await changePawn(actor, pawn.id, { ...redeem, interestAmount: "6000", interestNote: "regular customer" });
    expect(done).toMatchObject({ status: "REDEEMED", interestPaid: 6_000_00n });
    expect(done.transaction).toMatchObject({ received: "20600000", interest: "600000", interestDiscount: "400000", note: "regular customer" });
    const ledger = await test.client.walletLedgerEntry.findMany({ orderBy: { refType: "asc" } });
    expect(ledger.map((row) => [row.refType, row.amount])).toEqual([
      ["PAWN_ADVANCE", 200_000_00n], ["PAWN_INTEREST", 6_000_00n], ["PAWN_REDEMPTION", 200_000_00n],
    ]);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(506_000_00n);
    const audit = await test.client.auditLog.findFirstOrThrow({ where: { action: "REDEEM", resourceId: pawn.id } });
    expect(JSON.parse(audit.after ?? "{}")).toMatchObject({ calculatedInterest: "1000000", adjustedInterest: "600000", interestDiscount: "400000" });
    expect(audit.reason).toBe("regular customer");
  });

  it("collects interest above the calculated amount when entered at redemption", async () => {
    const pawn = await acceptPawn(actor, input());
    test.today = "2026-12-28";
    const redeem = { action: "REDEEM", walletId: "cash", quotedInterest: "1000000" } as const;
    const done = await changePawn(actor, pawn.id, { ...redeem, interestAmount: "14000", interestNote: "agreed amount" });
    expect(done).toMatchObject({ status: "REDEEMED", interestPaid: 14_000_00n });
    expect(done.transaction).toMatchObject({ received: "21400000", interest: "1400000", interestDiscount: "0", note: "agreed amount" });
    const ledger = await test.client.walletLedgerEntry.findMany({ orderBy: { refType: "asc" } });
    expect(ledger.map((row) => [row.refType, row.amount])).toEqual([
      ["PAWN_ADVANCE", 200_000_00n], ["PAWN_INTEREST", 14_000_00n], ["PAWN_REDEMPTION", 200_000_00n],
    ]);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(514_000_00n);
    const audit = await test.client.auditLog.findFirstOrThrow({ where: { action: "REDEEM", resourceId: pawn.id } });
    expect(JSON.parse(audit.after ?? "{}")).toMatchObject({ calculatedInterest: "1000000", adjustedInterest: "1400000", interestDiscount: "0" });
    expect(audit.reason).toBe("agreed amount");
  });

  it("scopes records to the tenant and branch and lets only the owner extend a deadline", async () => {
    const pawn = await acceptPawn(actor, input());
    test.today = "2027-01-14";
    const extend = { action: "RENEW_PAID", quotedDeadline: "2027-01-13", quotedInterest: "2000000", walletId: "cash" } as const;
    await expect(changePawn({ ...actor, businessId: "another-business", allBranches: true }, pawn.id, extend)).rejects.toMatchObject({ status: 404 });
    await expect(changePawn({ ...actor, branchIds: [] }, pawn.id, extend)).rejects.toMatchObject({ status: 404 });
    await expect(changePawn({ ...actor, roleName: "Cashier" }, pawn.id, extend)).rejects.toMatchObject({ status: 403 });
    const redeem = { action: "REDEEM", walletId: "cash", quotedInterest: "2000000" } as const;
    await expect(changePawn(actor, pawn.id, redeem)).rejects.toMatchObject({ status: 422 });
    await expect(changePawn(actor, pawn.id, { ...extend, quotedInterest: "1000000" })).rejects.toMatchObject({ status: 409 });
    await expect(changePawn(actor, pawn.id, extend)).resolves.toMatchObject({
      status: "ACTIVE", graceUntil: "2027-02-13", interestPaid: 20_000_00n, capitalizedInterest: 0n,
    });
    await expect(changePawn(actor, pawn.id, extend)).rejects.toMatchObject({ status: 409 });
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(320_000_00n);
    await changePawn(actor, pawn.id, redeem);
    expect(await test.client.pawn.findUnique({ where: { id: pawn.id } })).toMatchObject({ status: "REDEEMED", interestPaid: 40_000_00n });
  });

  it("only compounds unpaid interest at renewal and records it as income when collected", async () => {
    const pawn = await acceptPawn(actor, input());
    const renew = { action: "RENEW_UNPAID", quotedDeadline: "2027-01-13", quotedInterest: "2000000" } as const;
    test.today = "2027-01-12";
    await expect(changePawn(actor, pawn.id, renew)).rejects.toMatchObject({ status: 422 });
    test.today = "2027-01-13";
    await expect(changePawn(actor, pawn.id, renew)).resolves.toMatchObject({
      graceUntil: "2027-02-13", capitalizedInterest: 20_000_00n, interestPaid: null,
    });
    test.today = "2027-02-13";
    await expect(changePawn(actor, pawn.id, { ...renew, quotedDeadline: "2027-02-13", quotedInterest: "2200000" })).resolves.toMatchObject({
      graceUntil: "2027-03-13", capitalizedInterest: 42_000_00n, interestPaid: null,
    });
    expect(await test.client.walletLedgerEntry.count()).toBe(1);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(300_000_00n);
    test.today = "2027-02-14";
    await changePawn(actor, pawn.id, { action: "REDEEM", walletId: "cash", quotedInterest: "6620000" });
    const ledger = await test.client.walletLedgerEntry.findMany({ orderBy: { refType: "asc" } });
    expect(ledger.map((entry) => [entry.refType, entry.amount])).toEqual([
      ["PAWN_ADVANCE", 200_000_00n], ["PAWN_INTEREST", 66_200_00n], ["PAWN_REDEMPTION", 200_000_00n],
    ]);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(566_200_00n);
  });

  it("takes only the original principal when redeeming on the same due day as a paid renewal", async () => {
    const pawn = await acceptPawn(actor, input());
    test.today = "2027-01-13";
    await changePawn(actor, pawn.id, { action: "RENEW_PAID", quotedDeadline: "2027-01-13", quotedInterest: "2000000", walletId: "cash" });
    await expect(changePawn(actor, pawn.id, { action: "REDEEM", walletId: "cash", quotedInterest: "0" })).resolves.toMatchObject({
      status: "REDEEMED", interestPaid: 20_000_00n,
    });
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(520_000_00n);
  });

  it("forfeits only after the deadline and makes no new wallet entry", async () => {
    const pawn = await acceptPawn(actor, input());
    const forfeit = { action: "FORFEIT", reason: "Deadline passed" } as const;
    test.today = "2027-01-13";
    await expect(changePawn(actor, pawn.id, forfeit)).rejects.toMatchObject({ status: 422 });
    test.today = "2027-01-14";
    await expect(changePawn({ ...actor, roleName: "Cashier" }, pawn.id, forfeit)).rejects.toMatchObject({ status: 403 });
    await changePawn(actor, pawn.id, forfeit);
    expect(await test.client.pawn.findUnique({ where: { id: pawn.id } })).toMatchObject({ status: "FORFEITED" });
    expect(await test.client.walletLedgerEntry.count()).toBe(1);
  });

  it("collects partial interest without renewing and compounds only the remaining interest", async () => {
    const pawn = await acceptPawn(actor, input());
    const pay = { action: "PAY_INTEREST", walletId: "cash", amount: "8000", quotedVersion: 0 } as const;
    const cashier = { ...actor, roleName: "Cashier" };
    await expect(changePawn(cashier, pawn.id, pay)).resolves.toMatchObject({
      dueDate: "2027-01-13", graceUntil: null, periodInterestPaid: 8_000_00n, interestCredit: 0n,
    });
    await expect(changePawn(cashier, pawn.id, pay)).rejects.toMatchObject({ status: 409 });
    test.today = "2027-01-13";
    await expect(changePawn(actor, pawn.id, {
      action: "RENEW_UNPAID", quotedDeadline: "2027-01-13", quotedInterest: "1200000", quotedVersion: 1,
    })).resolves.toMatchObject({ capitalizedInterest: 12_000_00n, periodInterestPaid: 0n, interestPaid: 8_000_00n });
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(308_000_00n);
  });

  it("carries extra cash forward, applies it without another deposit, and refunds unused credit on closing", async () => {
    const pawn = await acceptPawn(actor, input());
    await expect(changePawn(actor, pawn.id, {
      action: "PAY_INTEREST", walletId: "cash", amount: "45000", quotedVersion: 0,
    })).resolves.toMatchObject({ interestPaid: 20_000_00n, periodInterestPaid: 20_000_00n, interestCredit: 25_000_00n });
    expect(await test.client.walletLedgerEntry.count()).toBe(3);
    test.today = "2027-01-13";
    await expect(changePawn(actor, pawn.id, {
      action: "RENEW_PAID", quotedDeadline: "2027-01-13", quotedInterest: "0", quotedVersion: 1,
    })).resolves.toMatchObject({ interestPaid: 40_000_00n, periodInterestPaid: 20_000_00n, interestCredit: 5_000_00n });
    expect(await test.client.pawnInterestCreditApplication.findMany()).toMatchObject([{ amount: 20_000_00n, date: test.today }]);
    expect(await test.client.walletLedgerEntry.count()).toBe(3);
    await expect(changePawn(actor, pawn.id, {
      action: "REDEEM", walletId: "cash", quotedInterest: "0", quotedVersion: 2,
    })).resolves.toMatchObject({ status: "REDEEMED", interestPaid: 20_000_00n, interestCredit: 0n });
    const wallet = await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } });
    expect(wallet.currentBalance).toBe(520_000_00n);
  });

  it("requires a refund wallet when forfeiting a pawn with unused advance interest", async () => {
    const pawn = await acceptPawn(actor, input());
    await changePawn(actor, pawn.id, { action: "PAY_INTEREST", walletId: "cash", amount: "25000", quotedVersion: 0 });
    test.today = "2027-01-14";
    const forfeit = { action: "FORFEIT", reason: "Deadline passed" } as const;
    await expect(changePawn(actor, pawn.id, forfeit)).rejects.toMatchObject({ status: 422 });
    await expect(changePawn(actor, pawn.id, { ...forfeit, walletId: "cash" })).resolves.toMatchObject({
      status: "FORFEITED", interestPaid: 20_000_00n, interestCredit: 0n,
    });
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(320_000_00n);
  });

  it("reprints each saved payment with the original allocation, wallet and balance", async () => {
    const pawn = await acceptPawn(actor, input());
    const first = await changePawn(actor, pawn.id, {
      action: "PAY_INTEREST", walletId: "cash", amount: "8000", quotedVersion: 0,
    });
    const second = await changePawn(actor, pawn.id, {
      action: "PAY_INTEREST", walletId: "cash", amount: "15000", quotedVersion: 1,
    });
    expect(first.transaction).toMatchObject({ received: "800000", interest: "800000", prepaid: "0", remainingInterest: "1200000" });
    expect(second.transaction).toMatchObject({ received: "1500000", interest: "1200000", prepaid: "300000", prepaidBalance: "300000", remainingInterest: "0" });
    await test.client.wallet.update({ where: { id: "cash" }, data: { name: "Cash today" } });
    const history = await listPawnTransactions(actor, pawn.id, 1, 25);
    expect(history.total).toBe(2);
    expect(history.rows).toEqual(expect.arrayContaining([
      { ...first.transaction, walletName: "Cash" },
      { ...second.transaction, walletName: "Cash" },
    ]));
    await expect(listPawnTransactions({ ...actor, branchIds: [] }, pawn.id, 1, 25)).rejects.toMatchObject({ status: 404 });
    await test.client.wallet.update({ where: { id: "cash" }, data: { name: "Cash" } });
  });

  it("reconstructs older interest receipts and redemption details from saved data", async () => {
    const pawn = await acceptPawn(actor, input());
    const payment = await changePawn(actor, pawn.id, { action: "PAY_INTEREST", walletId: "cash", amount: "8000", quotedVersion: 0 });
    test.today = "2026-12-28";
    const redeemed = await changePawn(actor, pawn.id, { action: "REDEEM", walletId: "cash", quotedInterest: "200000" });
    await test.client.auditLog.update({ where: { id: payment.transaction.id }, data: {
      after: JSON.stringify({ amount: "800000", applied: "800000", credit: "0", walletId: "cash", due: "2027-01-13" }),
    } });
    await test.client.auditLog.update({ where: { id: redeemed.transaction.id }, data: {
      after: JSON.stringify({ status: "REDEEMED", interestPaid: "1000000", refundInterest: "0", refundCredit: "0" }),
    } });
    const history = await listPawnTransactions(actor, pawn.id, 1, 25);
    expect(history.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: payment.transaction.id, received: "800000", remainingInterest: null, walletName: "Cash" }),
      expect.objectContaining({ id: redeemed.transaction.id, received: "20200000", principal: "20000000", interest: "200000", walletName: "Cash" }),
    ]));
  });

  it("reports current collateral separately from monthly pawn cash and counts prepaid interest when applied", async () => {
    const held = await acceptPawn(actor, input());
    const redeemed = await acceptPawn(actor, input());
    await changePawn(actor, held.id, { action: "PAY_INTEREST", walletId: "cash", amount: "25000", quotedVersion: 0 });
    test.today = "2026-12-14";
    await changePawn(actor, redeemed.id, { action: "REDEEM", walletId: "cash", quotedInterest: "1000000" });
    await test.client.walletLedgerEntry.updateMany({ data: { createdAt: new Date("2026-12-14T04:00:00Z") } });

    test.today = "2027-01-13";
    await changePawn(actor, held.id, { action: "RENEW_PAID", quotedDeadline: "2027-01-13", quotedInterest: "0", quotedVersion: 1 });
    const december = await buildPawnReport(actor, "2026-12");
    const january = await buildPawnReport(actor, "2027-01", "counter");
    expect(december.currencies).toMatchObject([{
      currency: "MMK", activeCount: 1, overdueCount: 0, marketValue: 300_000_00n,
      principalDue: 200_000_00n, interestDue: 15_000_00n, receivable: 215_000_00n, prepaidHeld: 0n,
      advanced: 400_000_00n, principalRepaid: 200_000_00n, interestCollected: 30_000_00n,
      prepaidCollected: 5_000_00n, prepaidApplied: 0n, interestIncome: 30_000_00n, cashNet: -165_000_00n,
    }]);
    expect(january.currencies).toMatchObject([{
      activeCount: 1, receivable: 215_000_00n, advanced: 0n, interestCollected: 0n,
      prepaidCollected: 0n, prepaidApplied: 5_000_00n, interestIncome: 5_000_00n, cashNet: 0n,
    }]);
  });

  it("scopes pawn reports by branch and keeps currencies separate", async () => {
    await test.client.branch.create({ data: { id: "other-counter", businessId: actor.businessId, name: "Other counter", code: "OC" } });
    await test.client.wallet.create({
      data: { id: "other-cash", businessId: actor.businessId, branchId: "other-counter", name: "THB cash", code: "THB", currency: "THB", currentBalance: 500_000_00n },
    });
    const owner = { ...actor, allBranches: true };
    await acceptPawn(actor, input());
    await acceptPawn(owner, { ...input(), walletId: "other-cash" });
    await expect(buildPawnReport(actor, "2026-12", "other-counter")).rejects.toMatchObject({ status: 403 });
    await expect(buildPawnReport({ ...actor, roleName: "Cashier" }, "2026-12")).rejects.toMatchObject({ status: 403 });
    expect((await buildPawnReport(actor, "2026-12")).currencies).toMatchObject([{ currency: "MMK", activeCount: 1 }]);
    expect((await buildPawnReport(owner, "2026-12")).currencies).toMatchObject([
      { currency: "MMK", activeCount: 1 }, { currency: "THB", activeCount: 1 },
    ]);
  });

  it("imports opening balances once without posting cash or changing the month's interest income", async () => {
    const csv = "reference,customer_name,item,intake_date,due_date,market_value,principal,interest_paid_this_term\r\n"
      + 'old-1,Customer,"Phone, blue",14/11/2026,2026-12-13,"180,000",120000,4000\r\n';
    const input = { csv, branchId: "counter", currency: "MMK" } as const;
    const preview = await importPawnOpenings(actor, input, DEFAULT_PAWN_TERMS);
    expect(preview).toMatchObject({ ready: 1, imported: 0, errors: [], rows: [{ txnNo: "IMP-OLD-1", principal: 120_000_00n }] });
    expect(await test.client.pawn.count()).toBe(0);
    await expect(importPawnOpenings(actor, { ...input, csv: csv.replace("120000", "121000"), previewKey: preview.key }, DEFAULT_PAWN_TERMS))
      .rejects.toMatchObject({ status: 409 });
    const verified = { ...input, previewKey: preview.key };
    await expect(importPawnOpenings(actor, verified, DEFAULT_PAWN_TERMS)).resolves.toMatchObject({ imported: 1, skipped: 0 });
    await expect(importPawnOpenings(actor, verified, DEFAULT_PAWN_TERMS)).resolves.toMatchObject({ imported: 0, skipped: 1 });
    expect(await test.client.pawn.findMany()).toMatchObject([{ txnNo: "IMP-OLD-1", payoutWalletId: null, periodInterestPaid: 4_000_00n, interestPaid: 4_000_00n }]);
    expect(await test.client.walletLedgerEntry.count()).toBe(0);
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(500_000_00n);
    expect((await buildPawnReport(actor, "2026-12")).currencies).toMatchObject([{
      marketValue: 180_000_00n, receivable: 128_000_00n, interestCollected: 0n, interestIncome: 0n, advanced: 0n,
    }]);
  });

  it("blocks the sample row, malformed dates and access by non-owners", async () => {
    const base = { branchId: "counter", currency: "MMK" } as const;
    await expect(importPawnOpenings({ ...actor, roleName: "Cashier" }, { ...base, csv: pawnImportTemplate() }, DEFAULT_PAWN_TERMS))
      .rejects.toMatchObject({ status: 403 });
    const sample = await importPawnOpenings(actor, { ...base, csv: pawnImportTemplate() }, DEFAULT_PAWN_TERMS);
    expect(sample).toMatchObject({ ready: 0, errors: [{ row: 2, field: "reference" }] });
    const csv = "reference,customer_name,item,intake_date,due_date,market_value,principal\nold-1,Customer,Phone,12/12/06,2026-12-13,180000,120000";
    const invalid = await importPawnOpenings(actor, { ...base, csv }, DEFAULT_PAWN_TERMS);
    expect(invalid).toMatchObject({ ready: 0, errors: [{ row: 2, field: "intake_date" }] });
    await expect(importPawnOpenings(actor, { ...base, csv, previewKey: invalid.key }, DEFAULT_PAWN_TERMS))
      .rejects.toMatchObject({ status: 422 });
    expect(await test.client.pawn.count()).toBe(0);
  });

  it("requires phone shop opt-in and preserves an accepted pawn's terms", async () => {
    const businessId = actor.businessId;
    const modules = await test.client.systemSetting.create({ data: { businessId, key: "modules", value: JSON.stringify(moduleSettingForCategory("MINI_MART")) } });
    const terms = { earlyRateBps: 425, monthlyRateBps: 850, earlyDays: 10, termDays: 25, advanceLimitBps: 6000, termsNote: "Test voucher terms" };
    const setting = await test.client.systemSetting.create({ data: { businessId, key: PAWN_SETTINGS_KEY, value: JSON.stringify({ enabled: true, ...terms }) } });
    await expect(loadPawnSettings(businessId)).rejects.toMatchObject({ status: 403 });
    await test.client.systemSetting.update({ where: { id: modules.id }, data: { value: JSON.stringify(moduleSettingForCategory("MOBILE_SHOP")) } });
    await test.client.systemSetting.update({ where: { id: setting.id }, data: { value: JSON.stringify({ enabled: false, ...terms }) } });
    await expect(requireEnabledPawnTerms(businessId)).rejects.toMatchObject({ status: 403 });
    await test.client.systemSetting.update({ where: { id: setting.id }, data: { value: JSON.stringify({ enabled: true, ...terms }) } });
    const configured = await requireEnabledPawnTerms(businessId);
    await expect(acceptPawn(actor, { ...input(), marketValue: "200000", principal: "120000.01" }, configured)).rejects.toMatchObject({ status: 422 });
    const pawn = await acceptPawn(actor, { ...input(), marketValue: "200000", principal: "120000" }, configured);
    expect(pawn).toMatchObject({ ...terms, dueDate: "2027-01-07" });

    await test.client.systemSetting.update({ where: { id: setting.id }, data: { value: JSON.stringify({ enabled: true, ...DEFAULT_PAWN_TERMS }) } });
    test.today = "2026-12-23";
    await changePawn(actor, pawn.id, { action: "REDEEM", walletId: "cash", quotedInterest: "510000" });
    expect(await test.client.pawn.findUnique({ where: { id: pawn.id } })).toMatchObject({ status: "REDEEMED", interestPaid: 5_100_00n, earlyRateBps: 425 });
  });

  it("splits the advance across two wallets, tops up within the limit, and edits details", async () => {
    await test.client.wallet.upsert({
      where: { id: "kbz" },
      create: { id: "kbz", businessId: actor.businessId, branchId: "counter", name: "KBZ", code: "KBZ", currentBalance: 500_000_00n },
      update: { currentBalance: 500_000_00n },
    });
    // Phone worth 500,000: shop rule allows 333,333; customer takes 100,000 first.
    const pawn = await acceptPawn(actor, {
      ...input(), marketValue: "500000", principal: "100000", walletId: undefined,
      payouts: [{ walletId: "cash", amount: "60000" }, { walletId: "kbz", amount: "40000" }],
    });
    expect(await test.client.walletLedgerEntry.findMany({ orderBy: { amount: "desc" } }))
      .toMatchObject([{ walletId: "cash", amount: 60_000_00n }, { walletId: "kbz", amount: 40_000_00n }]);
    await expect(acceptPawn(actor, {
      ...input(), payouts: [{ walletId: "cash", amount: "1" }, { walletId: "kbz", amount: "1" }],
    })).rejects.toMatchObject({ status: 422 });

    // Evening top-up of 150,000, split again; total 250,000 stays under the limit.
    const topped = await changePawn(actor, pawn.id, {
      action: "TOP_UP", amount: "150000", quotedVersion: pawn.version,
      payouts: [{ walletId: "cash", amount: "100000" }, { walletId: "kbz", amount: "50000" }],
    });
    expect(topped.principal).toBe(250_000_00n);
    expect(topped.transaction).toMatchObject({ action: "TOP_UP", received: "-15000000", principal: "15000000" });
    expect((await test.client.wallet.findUniqueOrThrow({ where: { id: "cash" } })).currentBalance).toBe(340_000_00n);
    // Interest is flat per period on the new principal: 10% of 250,000.
    const history = await listPawnTransactions(actor, pawn.id, 1, 10);
    expect(history.rows[0]).toMatchObject({ action: "TOP_UP", remainingInterest: "2500000" });
    // One more kyat past the remaining headroom (83,333.33) is refused.
    await expect(changePawn(actor, pawn.id, {
      action: "TOP_UP", amount: "83333.34", quotedVersion: topped.version,
      payouts: [{ walletId: "cash", amount: "83333.34" }],
    })).rejects.toMatchObject({ status: 422 });

    const edited = await editPawn(actor, pawn.id, {
      customerName: "Corrected name", customerPhone: "0912345678", serial: "imei-9",
      quotedVersion: topped.version,
    });
    expect(edited).toMatchObject({ customerName: "Corrected name", serial: "IMEI-9", principal: 250_000_00n });
    await expect(editPawn({ ...actor, roleName: "Cashier" }, pawn.id, {
      marketValue: "600000", quotedVersion: edited.version,
    })).rejects.toMatchObject({ status: 403 });
    expect(await test.client.auditLog.count({ where: { resourceId: pawn.id, action: "EDIT" } })).toBe(1);
  });
});
