import type { RepairFlow } from "@/lib/repairFlow";

/** Only wallet-linked jobs bought per job supply an extra financial parts expense.
 * Record-only job costs remain on the job; real costs are entered as Daily Service Expense.
 * Stock-parts purchases are real expense entries and are never filtered by this rule. */
export function countsRepairJobParts(flow: RepairFlow): boolean {
  return flow.money === "job" && flow.parts === "job";
}

export function repairJobPartsExpense(flow: RepairFlow, jobParts: bigint): bigint {
  return countsRepairJobParts(flow) && jobParts > 0n ? jobParts : 0n;
}

/** Record-only financial service income comes from Daily Service Income, not job
 * payments/refunds. Existing ledger history remains in wallet cash-flow reporting.
 * Linked-mode collections/refunds and real daily expenses still count in full. */
export function repairFinancialTotals(
  flow: RepairFlow,
  money: { collected: bigint; dailyIncome: bigint; dailyExpense: bigint; jobParts: bigint },
) {
  const income = (flow.money === "record" ? 0n : money.collected) + money.dailyIncome;
  const parts = repairJobPartsExpense(flow, money.jobParts);
  const expense = money.dailyExpense + parts;
  return { income, parts, expense, profit: income - expense };
}
