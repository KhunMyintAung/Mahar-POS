import { beforeEach, describe, expect, it, vi } from "vitest";
import { separatePayDates } from "@/lib/payrollMath";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/services/walletService", () => ({ reverseLedgerEntries: vi.fn() }));
vi.mock("@/services/technicianService", () => ({ technicianPerformance: vi.fn() }));
vi.mock("@/services/incomeExpenseService", () => ({
  createIncomeExpenseEntry: vi.fn(async () => ({ id: "exp-1" })),
  reverseIncomeExpense: vi.fn(),
}));

import { createIncomeExpenseEntry } from "@/services/incomeExpenseService";
import { giveAdvance, paySalary } from "@/services/staffService";

const entry = vi.mocked(createIncomeExpenseEntry);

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
  beforeEach(() => entry.mockClear());

  it("records a new advance as an expense on the day it was given", async () => {
    const tx = {
      staff: { findFirst: vi.fn(async () => ({ id: "s1", name: "Su Su", active: true })) },
      wallet: { findFirst: vi.fn(async () => ({ branchId: "br-1" })) },
      staffAdvance: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "adv-1", ...data })) },
    };
    await giveAdvance(tx as never, {
      businessId: "shop", userId: "u", staffId: "s1", amount: 5_000n, walletId: "w1", date: "2026-12-01",
    });
    expect(entry).toHaveBeenCalledWith(tx, expect.objectContaining({
      date: "2026-12-01", amount: 5_000n, type: "EXPENSE",
    }));
    expect(tx.staffAdvance.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ date: "2026-12-01", expenseId: "exp-1" }),
    });
  });

  it("pays the attendance bonus with the salary on payday and does not move the advance", async () => {
    const tx = salaryTx({ expenseId: "already" });
    await paySalary(tx as never, {
      businessId: "shop", userId: "u", staffId: "s1", month: "2026-12", walletId: "w1", date: "2026-12-31",
      commission: 0n, bonus: 0n, otherDeduction: 0n,
    });
    expect(entry).toHaveBeenCalledTimes(1);
    expect(entry).toHaveBeenCalledWith(tx, expect.objectContaining({
      date: "2026-12-31",
      amount: 315_000n,
      description: "Salary 2026-12 · Su Su",
    }));
    expect(tx.staffAdvance.update).not.toHaveBeenCalled();
    expect(tx.staffAdvance.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["adv-1"] } },
      data: { salaryPaymentId: "pay-1" },
    });
  });

  it("files an older advance on its own date instead of adding it to payday", async () => {
    const tx = salaryTx({ expenseId: null });
    await paySalary(tx as never, {
      businessId: "shop", userId: "u", staffId: "s1", month: "2026-12", walletId: "w1", date: "2026-12-31",
      commission: 0n, bonus: 0n, otherDeduction: 0n,
    });
    expect(entry).toHaveBeenNthCalledWith(1, tx, expect.objectContaining({
      date: "2026-12-01", amount: 5_000n, moneyOut: 0n, description: "Advance · Su Su",
    }));
    expect(entry).toHaveBeenNthCalledWith(2, tx, expect.objectContaining({
      date: "2026-12-31", amount: 315_000n,
    }));
  });
});
