import { addDays, isValidBusinessDate, isValidMonth, todayBusinessDate } from "./dates";
import { ApiError } from "./api";
import { STOCK_BRANDS, type Report } from "@/services/reportService";
import type { Cell, Sheet } from "./xlsx";
import { summarySections, summaryStatement } from "./reportSummary";

/** Shared by the Excel download and the Google Sheet sync, so both carry the same sheets:
 *  the daily (or monthly) summary, and the stock of the chosen categories. Nothing else,
 *  so the sheets stay easy to read. */

/** The dates a report covers. day: YYYY-MM-DD, month: YYYY-MM, year: YYYY, range: from/to. */
export function resolvePeriod(kind: string | null, value: string | null, from?: string | null, to?: string | null) {
  const today = todayBusinessDate();
  if (kind === "range") {
    if (!from || !to || !isValidBusinessDate(from) || !isValidBusinessDate(to) || from > to) throw new ApiError(422, "Pick a valid date range");
    if (addDays(from, 731) < to) throw new ApiError(422, "A range can be at most two years");
    return { kind: "range" as const, from, to, label: `${from} – ${to}` };
  }
  if (kind === "year") {
    if (value && (!/^\d{4}$/.test(value) || !isValidBusinessDate(`${value}-01-01`))) throw new ApiError(422, "Pick a valid year");
    const y = value || today.slice(0, 4);
    return { kind: "year" as const, from: `${y}-01-01`, to: `${y}-12-31`, label: y };
  }
  if (kind === "day") {
    if (value && !isValidBusinessDate(value)) throw new ApiError(422, "Pick a valid date");
    const d = value || today;
    return { kind: "day" as const, from: d, to: d, label: d };
  }
  if (value && !isValidMonth(value)) throw new ApiError(422, "Pick a valid month");
  const m = value || today.slice(0, 7);
  const end = new Date(`${m}-01T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { kind: "month" as const, from: `${m}-01`, to: end.toISOString().slice(0, 10), label: m };
}

const n = (minor: bigint) => Number(minor) / 100;

type SummaryRow = Pick<Report["rows"][number], "period" | "inc" | "exp" | "salary"> & {
  /** Tax collected on sales; the column only appears once a shop has collected some,
   *  so a sheet's layout never shifts for a shop that takes no tax. */
  taxCollected?: bigint;
};
type SheetReport = Pick<Report, "groupBy" | "shown" | "settings" | "stock" | "stockByBrand"> & {
  totals: SummaryRow;
  rows: SummaryRow[];
};

/** for: which file the sheets go in; the shop picks whether each carries the Stock sheet. */
export function reportSheets(r: SheetReport, forFile: "download" | "sheet"): Sheet[] {
  const t = r.totals;
  const parts = summarySections.filter(([section]) => r.shown[section]);

  const width = parts.length + 2;
  // Tax collected is not income and not in the net; its own column, last, when there is any.
  const showTax = (t.taxCollected ?? 0n) > 0n;
  const head1: Cell[] = ["", "Income", ...Array(width - 1).fill(""), "Expense", ...Array(width).fill(""), "", ...(showTax ? [""] : [])];
  const head2: Cell[] = [r.groupBy === "day" ? "Date" : "Month",
    ...parts.map(([, en]) => en), "Other income", "Total income",
    ...parts.map(([, , cost]) => cost), "Bill expenses", "Other Expense", "Total Expense", "Net Profit / Loss",
    ...(showTax ? ["ကောက်ခံထားသော အခွန်"] : [])];
  const line = (x: SummaryRow, label: string): Cell[] => {
    const totals = summaryStatement(x);
    return [
      label, ...parts.map(([k]) => n(x.inc[k])), n(totals.otherIncome), n(x.inc.total),
      ...parts.map(([k]) => n(x.exp[k])), n(totals.billExpense), n(totals.otherExpense), n(totals.expense), n(totals.net),
      ...(showTax ? [n(x.taxCollected ?? 0n)] : []),
    ];
  };
  // Laid out the same on every sync (the sync only rewrites values, so a shift would put the
  // owner's own formatting on the wrong rows): two heading rows, a line per day / month.
  const daily = [head1, head2, ...r.rows.map((x) => line(x, x.period)), line(t, "TOTAL")];

  const sheets: Sheet[] = [
    { name: r.groupBy === "day" ? "Daily summary" : "Monthly summary", rows: daily, boldRows: [1, daily.length - 1] },
  ];
  if (r.settings.stockCategoryIds.length && r.settings.stockIn[forFile]) sheets.push(stockSheet(r.stock, r.stockByBrand));
  return sheets;
}

/** Stock laid out the way the shop keeps it: each brand (or category) side by side as a Name /
 *  QTY pair, and on the right a summary of each (items, units, and items at zero). */
function stockSheet(stock: Report["stock"], byBrand: boolean): Sheet {
  // By brand: every brand always has its pair of columns, in the same order, even with no
  // items yet; the sync rewrites values only, so columns that came and went would move the
  // owner's formatting onto the wrong brand. By category: one pair per category, A to Z.
  const names = byBrand
    ? [...STOCK_BRANDS.map((b) => b.name), "Other"]
    : [...new Set(stock.map((i) => i.group))].sort((a, b) => (a === "Other" ? 1 : b === "Other" ? -1 : a.localeCompare(b)));
  const groups = new Map<string, Report["stock"]>(names.map((g) => [g, []]));
  for (const i of stock) groups.set(i.group, [...(groups.get(i.group) ?? []), i]);
  const label = (g: string) => (g === "Other" ? "အခြား ပစ္စည်းများ" : g);
  const height = Math.max(0, ...names.map((g) => groups.get(g)!.length));
  const summaryCol = names.length * 2 + 1;
  const rows: Cell[][] = [[...names.flatMap((g) => [label(g), "QTY"]), "", "Brand / Category", "Items", "Units", "Zero Qty"]];
  for (let r = 0; r < height; r++) {
    const row: Cell[] = [];
    for (const g of names) {
      const item = groups.get(g)![r];
      row.push(item ? item.name : "", item ? item.quantity : "");
    }
    rows.push(row);
  }
  // Summary block beside the columns, one brand per row, then the total.
  const summary: Cell[][] = names.map((g) => {
    const list = groups.get(g)!;
    return [label(g), list.length, list.reduce((a, i) => a + i.quantity, 0), list.filter((i) => i.quantity <= 0).length];
  });
  summary.push(["TOTAL", stock.length, stock.reduce((a, i) => a + i.quantity, 0), stock.filter((i) => i.quantity <= 0).length]);
  summary.forEach((line, k) => {
    const row = rows[k + 1] ?? (rows[k + 1] = []);
    while (row.length < summaryCol) row.push("");
    row.push(...line);
  });
  return { name: "Stock", rows, boldRows: [summary.length] };
}
