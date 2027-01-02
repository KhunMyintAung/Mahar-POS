export const summarySections = [
  ["sales", "Sales", "Cost of goods"],
  ["service", "Service", "Service cost"],
] as const;

type Minor = bigint | string;

/** The compact summary shows bill (biller) expense on its own line, split out of
 *  Other expense, and includes payroll in net profit. Totals are unchanged. */
export function summaryStatement(row: {
  inc: { other: Minor; topup: Minor; total: Minor };
  exp: { other: Minor; topup: Minor; total: Minor };
  salary: Minor;
}) {
  const salary = BigInt(row.salary);
  const expense = BigInt(row.exp.total) + salary;
  return {
    otherIncome: BigInt(row.inc.other) + BigInt(row.inc.topup),
    billExpense: BigInt(row.exp.topup),
    otherExpense: BigInt(row.exp.other) + salary,
    expense,
    net: BigInt(row.inc.total) - expense,
  };
}

/** Salary is a month-closing cost: counted once in Reports for the month the salary
 *  is for, not as an outgoing entry on payday. The cost is everything earned that
 *  month — net paid plus advances already handed over plus the deposit held back.
 *  Older payments filed a Staff Salary expense entry on payday, so they are left to
 *  that entry; an older advance's expense entry is taken off so it is not counted twice. */
export function monthClosingSalary(
  payment: { net: Minor; advanceDeduction: Minor; deposit: Minor; expenseId: string | null },
  legacyAdvanceExpense: Minor = 0n,
): bigint {
  if (payment.expenseId) return 0n;
  const total = BigInt(payment.net) + BigInt(payment.advanceDeduction) + BigInt(payment.deposit) - BigInt(legacyAdvanceExpense);
  return total > 0n ? total : 0n;
}

/** The closing day a month's salary belongs to in Reports. */
export function monthEndDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
