import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/sequence", () => ({ nextNumber: vi.fn(async () => "EXP-000009") }));
vi.mock("@/lib/incomeCategories", () => ({ ensureStandardCategories: vi.fn() }));
vi.mock("@/services/currencyService", () => ({ businessCurrency: vi.fn(async () => "MMK") }));
vi.mock("@/services/walletService", () => ({ postLedger: vi.fn(), reverseLedgerEntries: vi.fn() }));

import { billView, debtTransactions, debtsByPerson, isOutstandingDebt, isSettledDebt, outstandingDebts, paidDetail, peopleStillOwing, settledDebts, statementLines, statementTotals, stillOwedLines, type DebtRecord } from "@/components/DebtStatement";
import { recordPurchaseExpense, removePurchaseExpense } from "@/services/incomeExpenseService";
import { todayBusinessDate } from "@/lib/dates";
import { reverseLedgerEntries } from "@/services/walletService";

const rec = (over: Partial<DebtRecord>): DebtRecord => ({
  id: "r", txnNo: "CR-1", originalAmount: "0", paidAmount: "0", remainingAmount: "0", status: "UNPAID",
  customer: { id: "c1", name: "Ko Aung" }, payments: [], ...over,
});

describe("one person's debt statement", () => {
  const records = [
    rec({ id: "a", txnNo: "CR-1", creditDate: "2026-11-02", originalAmount: "5000000", paidAmount: "2000000", remainingAmount: "3000000", status: "PARTIAL",
      payments: [{ id: "p1", amount: "2000000", date: "2026-11-10" }] }),
    rec({ id: "b", txnNo: "CR-2", creditDate: "2026-11-05", originalAmount: "1000000", remainingAmount: "1000000" }),
    rec({ id: "c", txnNo: "CR-3", creditDate: "2026-11-06", originalAmount: "9900000", remainingAmount: "9900000", status: "CANCELLED" }),
  ];

  it("lists every day taken and paid, oldest first, with the running balance and totals", () => {
    const s = statementLines(records);
    expect(s.lines.map((l) => [l.date, l.took, l.paid, l.balance])).toEqual([
      ["2026-11-02", 5000000n, 0n, 5000000n],
      ["2026-11-05", 1000000n, 0n, 6000000n],
      ["2026-11-10", 0n, 2000000n, 4000000n],
    ]);
    expect([s.took, s.paid, s.owed]).toEqual([6000000n, 2000000n, 4000000n]);
  });

  it("gives one total row a person, biggest debt first, without cancelled records", () => {
    const people = debtsByPerson([
      ...records,
      rec({ id: "d", customer: { id: "c2", name: "Ma Hla" }, creditDate: "2026-11-07", originalAmount: "8000000", remainingAmount: "8000000" }),
      rec({ id: "e", customer: { id: "c3", name: "Paid Up" }, originalAmount: "100", paidAmount: "100", status: "PAID" }),
    ], "receivable");
    expect(people.map((p) => [p.name, p.count, p.owed])).toEqual([
      ["Ma Hla", 1, 8000000n], ["Ko Aung", 2, 4000000n], ["Paid Up", 1, 0n],
    ]);
    expect(peopleStillOwing(people).map((p) => p.name)).toEqual(["Ma Hla", "Ko Aung"]);
  });

  it("keeps paid bills out of the main list and shows the dates and amounts still owed", () => {
    const paid = rec({ id: "paid", txnNo: "CR-9", creditDate: "2026-11-01", originalAmount: "4000000", paidAmount: "4000000", remainingAmount: "0", status: "PAID",
      payments: [{ id: "p9", amount: "4000000", date: "2026-11-03", notes: "" }] });
    const open = records[0];
    expect(isOutstandingDebt(open.status, open.remainingAmount)).toBe(true);
    expect(isSettledDebt(paid.status, paid.remainingAmount)).toBe(true);
    expect(outstandingDebts([...records, paid]).map((r) => r.id)).toEqual(["a", "b"]);
    expect(settledDebts([...records, paid]).map((r) => r.id)).toEqual(["paid"]);
    expect(debtTransactions(open).map((t) => [t.date, t.kind, t.amount])).toEqual([
      ["2026-11-02", "took", 5000000n],
      ["2026-11-10", "paid", 2000000n],
    ]);
    expect(statementLines([...records, paid]).owed).toBe(4000000n);
  });

  it("keeps a customer payment under the sale, and does not treat it as a second debt", () => {
    const bill = billView(rec({
      id: "sale-debt", txnNo: "CRD-000001", creditDate: "2026-12-01",
      originalAmount: "5000000", paidAmount: "2000000", remainingAmount: "3000000", status: "PARTIAL",
      reference: "SAL-000009",
      sale: { saleNo: "SAL-000009", items: [{ name: "Glass", quantity: 1 }] },
      payments: [{ id: "p", amount: "2000000", date: "2026-12-02", notes: "" }],
    }));
    expect(bill.ref).toBe("SAL-000009");
    expect(bill.ref.includes("CRD")).toBe(false);
    expect(bill.took).toBe(5000000n);
    expect(bill.payments.map((p) => [p.date, p.amount])).toEqual([["2026-12-02", "2000000"]]);
    expect(statementTotals([rec({
      id: "sale-debt", txnNo: "CRD-000001", originalAmount: "5000000", remainingAmount: "3000000", status: "PARTIAL",
      sale: { saleNo: "SAL-000009", items: [{ name: "Glass", quantity: 1 }] },
      payments: [{ id: "p", amount: "2000000", date: "2026-12-02" }],
    })])).toEqual({ took: 5000000n, paid: 2000000n, owed: 3000000n });
  });

  it("shows one supplier purchase, with the money paid at purchase on its own date", () => {
    const bill = billView(rec({
      id: "pay", txnNo: "PAY-000005", payableDate: "2026-12-09", customer: undefined,
      supplier: { id: "s", name: "FoneClub" },
      originalAmount: "179100000", paidAmount: "0", remainingAmount: "179100000", status: "PARTIAL",
      reference: "PUR-000012",
      purchase: {
        txnNo: "PUR-000012", date: "2026-12-09", total: "214050000", paidAtPurchase: "34950000",
        items: [{ name: "Screen", quantity: 2 }],
      },
    }));
    expect(bill.ref).toBe("PUR-000012");
    expect(bill.what).toBe("Screen ×2");
    expect(bill.took).toBe(214050000n);
    expect(bill.left).toBe(179100000n);
    expect(bill.payments).toEqual([{ id: "at-pay", date: "2026-12-09", amount: "34950000", notes: "Paid at purchase" }]);
    const fone = rec({
      id: "pay", originalAmount: "179100000", remainingAmount: "179100000", status: "PARTIAL",
      purchase: { txnNo: "PUR-000012", date: "2026-12-09", total: "214050000", paidAtPurchase: "34950000", items: [{ name: "Screen", quantity: 2 }] },
    });
    expect(statementTotals([fone])).toEqual({ took: 214050000n, paid: 34950000n, owed: 179100000n });
    expect(stillOwedLines([fone])).toEqual([{ id: "pay", date: "2026-12-09", ref: "PUR-000012", what: "Screen ×2", left: 179100000n }]);
    expect(paidDetail([fone]).payments.map((p) => [p.date, p.amount, p.notes])).toEqual([["2026-12-09", "34950000", "Paid at purchase"]]);
    expect(paidDetail([fone]).settled).toEqual([]);
  });

  it("keeps a payment on an open customer bill out of the still-owed lines", () => {
    const open = rec({
      id: "a", txnNo: "SAL-000009", creditDate: "2026-12-01", originalAmount: "5000000", remainingAmount: "3000000", status: "PARTIAL",
      payments: [{ id: "p", amount: "2000000", date: "2026-12-02", notes: "" }],
    });
    const paid = rec({ id: "paid", txnNo: "SAL-000001", originalAmount: "4000000", remainingAmount: "0", status: "PAID", payments: [{ id: "p9", amount: "4000000", date: "2026-12-03" }] });
    expect(stillOwedLines([open, paid]).map((l) => l.id)).toEqual(["a"]);
    expect(paidDetail([open, paid]).payments.map((p) => p.id)).toEqual(["p"]);
    expect(paidDetail([open, paid]).settled.map((r) => r.id)).toEqual(["paid"]);
  });
});

function purchaseTx(date: string, entry: Record<string, unknown> | null = null) {
  const created: unknown[] = [];
  const tx = {
    purchase: {
      findFirst: vi.fn(async () => ({ id: "pu1", txnNo: "PUR-000001", status: "COMPLETED", total: 122000000n, paidAmount: 122000000n, date, branchId: "br1", line: "SALE", walletId: "w1", supplierId: null })),
      update: vi.fn(),
    },
    incomeExpense: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) => where.id ? entry : entry),
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: { data: unknown }) => { created.push(data); return { id: "ie1", txnNo: "EXP-000009" }; }),
      update: vi.fn(async () => ({})),
    },
    category: { findFirst: vi.fn(async () => ({ id: "cat-sale", name: "Daily Sale Expense" })) },
    wallet: { findUnique: vi.fn(async () => ({ id: "w1", currency: "MMK" })) },
    contact: { findUnique: vi.fn() },
    dailyClose: { findUnique: vi.fn(async () => null) },
  };
  return { tx: tx as never, raw: tx, created };
}

describe("purchase expense", () => {
  it("refuses to add an older day's purchase, so reports already given stay as they are", async () => {
    const { tx, created } = purchaseTx("2026-10-21");
    await expect(recordPurchaseExpense(tx, { businessId: "b1", userId: "u1", purchaseId: "pu1" })).rejects.toMatchObject({ status: 422 });
    expect(created).toHaveLength(0);
  });

  it("adds today's purchase on its own day", async () => {
    const { tx, created } = purchaseTx(todayBusinessDate());
    await recordPurchaseExpense(tx, { businessId: "b1", userId: "u1", purchaseId: "pu1" });
    expect(created).toEqual([expect.objectContaining({ date: todayBusinessDate(), amount: 122000000n, purchaseId: "pu1" })]);
  });

  it("voids a purchase's expense record without moving money", async () => {
    const entry = { id: "ie1", txnNo: "EXP-000009", businessId: "b1", branchId: "br1", status: "COMPLETED", type: "EXPENSE", amount: 122000000n, date: todayBusinessDate(), purchaseId: "pu1", deletedAt: null };
    const { tx, raw } = purchaseTx(todayBusinessDate(), entry);
    const r = await removePurchaseExpense(tx, { businessId: "b1", userId: "u1", purchaseId: "pu1", reason: "pressed by mistake" });
    expect(r).toMatchObject({ purchase: "PUR-000001", expense: "EXP-000009" });
    expect(raw.incomeExpense.update).toHaveBeenCalledWith({ where: { id: "ie1" }, data: { status: "REVERSED" } });
    expect(reverseLedgerEntries).not.toHaveBeenCalled();
  });

  it("says so when the purchase is not in expense", async () => {
    const { tx } = purchaseTx(todayBusinessDate(), null);
    await expect(removePurchaseExpense(tx, { businessId: "b1", userId: "u1", purchaseId: "pu1", reason: "pressed by mistake" })).rejects.toMatchObject({ status: 422 });
  });
});
