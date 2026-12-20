import type { Report } from "@/services/reportService";
import { summaryStatement } from "./reportSummary";
import type { Sheet } from "./xlsx";

type FinancialRow = Pick<Report["rows"][number], "period" | "inc" | "exp" | "salary" | "cashIn" | "cashOut"> & {
  /** Tax collected on sales; its column appears only once some was collected. */
  taxCollected?: bigint;
};
type StandardReport = Pick<Report, "from" | "to" | "currency" | "groupBy" | "wallets"> & {
  rows: FinancialRow[];
  totals: FinancialRow;
};

/** A consistent workbook for any shop, regardless of its custom report settings or visible modules. */
export function standardReportSheets(report: StandardReport): Sheet[] {
  const amount = (minor: bigint) => Number(minor) / 100;
  const period = report.groupBy === "day" ? "Date" : "Month";
  const range = [report.from, report.to, report.currency];
  const byPeriod = [...report.rows, { ...report.totals, period: "TOTAL" }];
  // Sales income is ex-tax; the tax collected rides in its own last column, not in profit.
  const showTax = (report.totals.taxCollected ?? 0n) > 0n;
  const profit = byPeriod.map((row) => {
    const summary = summaryStatement(row);
    return [
      row.period, amount(row.inc.sales), amount(row.inc.service), amount(summary.otherIncome), amount(row.inc.total),
      amount(row.exp.total), amount(row.salary), amount(summary.expense), amount(summary.net),
      ...(showTax ? [amount(row.taxCollected ?? 0n)] : []),
    ];
  });
  const cashFlow = byPeriod.map((row) => [
    row.period, amount(row.cashIn), amount(row.cashOut), amount(row.cashIn - row.cashOut),
  ]);
  return [
    {
      name: "Profit and loss",
      rows: [
        ["From", "To", "Currency"], range,
        [period, "Sales", "Service", "Other income", "Total income", "Costs and expenses before salary", "Staff salary", "Total expense", "Net profit / loss", ...(showTax ? ["ကောက်ခံထားသော အခွန်"] : [])],
        ...profit,
      ],
      boldRows: [0, 2, profit.length + 2],
    },
    {
      name: "Cash flow",
      rows: [
        ["From", "To", "Currency"], range,
        [period, "Cash in", "Cash out", "Net cash flow"],
        ...cashFlow,
      ],
      boldRows: [0, 2, cashFlow.length + 2],
    },
    {
      name: "Wallet balances",
      rows: [
        ["From", "To"], [report.from, report.to],
        ["Wallet", "Currency", "Opening balance", "Money in", "Money out", "Closing balance"],
        ...report.wallets.map((wallet) => [
          wallet.name, wallet.currency, amount(wallet.opening), amount(wallet.moneyIn), amount(wallet.moneyOut), amount(wallet.closing),
        ]),
      ],
      boldRows: [0, 2],
    },
  ];
}
