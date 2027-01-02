import { beforeEach, describe, expect, it, vi } from "vitest";
import { separatePayDates } from "@/lib/payrollMath";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/services/walletService", () => ({ postLedger: vi.fn(async () => ({})), reverseLedgerEntries: vi.fn() }));
vi.mock("@/services/closeGuard", () => ({ assertDateOpen: vi.fn(async () => {}) }));
vi.mock("@/services/technicianService", () => ({ technicianPerformance: vi.fn() }));
vi.mock("@/services/incomeExpenseService", () => ({
  createIncomeExpenseEntry: vi.fn(async () => ({ id: "exp-1" })),
  reverseIncomeExpense: vi.fn(),
}));

import { createIncomeExpenseEntry } from "@/services/incomeExpenseService";
import { giveAdvance, paySalary } from "@/services/staffService";
import { postLedger } from "@/services/walletService";
import { monthClosingSalary, monthEndDate } from "@/lib/reportSummary";

const entry = vi.mocked(createIncomeExpenseEntry);
const ledger = vi.mocked(postLedger);

describe("advance and salary dates", () => {
  it("keeps an advance on its day and the salary, bonus included, on payday", () => {
    const posted = separatePayDates({
      payday: "2026-12-31",
      net: 315_000n,
      advances: [{ date: "2026-12-01", amount: 5_000n }],
    });
    expect(posted.salary).toEqual({ date: "2026-12-31", amount: 315_000n });
    expect(posted.advances).toEqual([{ date: "2026-12-01", amount: 5_000n }]);
    expect(posted.salary.amount).not.toBe(315_000n + 5_000n);
  });
});

function salaryTx(advance: { expenseId: string | null }) {
  return {
    staff: { findFirst: vi.fn(async () => ({ id: "s1", name: "Su Su", active: true, salary: 300_000n, attendanceBonus: 20_000n, deposit: 0n })) },
    staffSalaryPayment: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "pay-1", ...data })),
    },
    staffAttendance: { findMany: vi.fn(async () => []) },
    staffAdvance: {
      findMany: vi.fn(async () => [{ id: "adv-1", amount: 5_000n, date: "2026-12-01", expenseId: advance.expenseId, walletId: "w1" }]),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({})),
    },
    wallet: { findFirst: vi.fn(async () => ({ branchId: "br-1" })) },
    dailyClose: { findUnique: vi.fn(async () => null) },
  };
}

describe("posting an advance and a salary", () => {
  beforeEach(() => { entry.mockClear(); ledger.mockClear(); });

  it("hands an advance out of the wallet with no expense entry", async () => {
    const tx = {
      staff: { findFirst: vi.fn(async () => ({ id: "s1", name: "Su Su", active: true })) },
      wallet: { findFirst: vi.fn(async () => ({ branchId: "br-1" })) },
      staffAdvance: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "adv-1", ...data })) },
    };
    await giveAdvance(tx as never, {
      businessId: "shop", userId: "u", staffId: "s1", amount: 5_000n, walletId: "w1", date: "2026-12-01",
    });
    expect(entry).not.toHaveBeenCalled();
    expect(ledger).toHaveBeenCalledWith(tx, expect.objectContaining({
      amount: 5_000n, direction: "CREDIT", refType: "STAFF_ADVANCE", refId: "adv-1",
    }));
    expect(tx.staffAdvance.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ date: "2026-12-01", expenseId: null }),
    });
  });

  it("pays net from the wallet on payday with no outgoing entry", async () => {
    const tx = salaryTx({ expenseId: "already" });
    await paySalary(tx as never, {
      businessId: "shop", userId: "u", staffId: "s1", month: "2026-12", walletId: "w1", date: "2026-12-31",
      commission: 0n, bonus: 0n, otherDeduction: 0n,
    });
    expect(entry).not.toHaveBeenCalled();
    expect(ledger).toHaveBeenCalledTimes(1);
    expect(ledger).toHaveBeenCalledWith(tx, expect.objectContaining({
      amount: 315_000n, direction: "CREDIT", refType: "STAFF_SALARY", refId: "pay-1",
      description: "Salary 2026-12 · Su Su",
    }));
    expect(tx.staffSalaryPayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ month: "2026-12", expenseId: null }),
    });
    expect(tx.staffAdvance.update).not.toHaveBeenCalled();
    expect(tx.staffAdvance.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["adv-1"] } },
      data: { salaryPaymentId: "pay-1" },
    });
  });

  it("does not file an older advance as an expense at payday either", async () => {
    const tx = salaryTx({ expenseId: null });
    await paySalary(tx as never, {
      businessId: "shop", userId: "u", staffId: "s1", month: "2026-12", walletId: "w1", date: "2026-12-31",
      commission: 0n, bonus: 0n, otherDeduction: 0n,
    });
    expect(entry).not.toHaveBeenCalled();
    expect(ledger).toHaveBeenCalledTimes(1);
    expect(ledger).toHaveBeenCalledWith(tx, expect.objectContaining({ amount: 315_000n, refType: "STAFF_SALARY" }));
  });
});

describe("month-closing salary in Reports", () => {
  it("counts net + advance + deposit once, on the for-month closing day", () => {
    expect(monthClosingSalary({ net: 315_000n, advanceDeduction: 5_000n, deposit: 10_000n, expenseId: null })).toBe(330_000n);
    expect(monthEndDate("2026-12")).toBe("2026-12-31");
    expect(monthEndDate("2027-02")).toBe("2027-02-28");
  });
  it("leaves older payments to their payday expense entry, and takes an older advance entry off", () => {
    expect(monthClosingSalary({ net: 315_000n, advanceDeduction: 5_000n, deposit: 0n, expenseId: "exp-1" })).toBe(0n);
    expect(monthClosingSalary({ net: 315_000n, advanceDeduction: 5_000n, deposit: 0n, expenseId: null }, 5_000n)).toBe(315_000n);
  });
});
