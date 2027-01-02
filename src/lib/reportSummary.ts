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
