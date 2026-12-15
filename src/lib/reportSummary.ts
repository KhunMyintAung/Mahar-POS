export const summarySections = [
  ["sales", "Sales", "Cost of goods"],
  ["service", "Service", "Service cost"],
] as const;

type Minor = bigint | string;

/** The compact summary groups biller amounts under Other and includes payroll in net profit. */
export function summaryStatement(row: {
  inc: { other: Minor; topup: Minor; total: Minor };
  exp: { other: Minor; topup: Minor; total: Minor };
  salary: Minor;
}) {
  const salary = BigInt(row.salary);
  const expense = BigInt(row.exp.total) + salary;
  return {
    otherIncome: BigInt(row.inc.other) + BigInt(row.inc.topup),
    otherExpense: BigInt(row.exp.other) + BigInt(row.exp.topup) + salary,
    expense,
    net: BigInt(row.inc.total) - expense,
  };
}
