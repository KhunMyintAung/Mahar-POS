import { describe, expect, it, vi } from "vitest";

// The report maths under test never touches the database.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import {
  addRow, countCosts, DEFAULT_REPORT_SETTINGS, incomeExpenseOf, saleRevenueExTax, sectionsOf,
  type PeriodRow,
} from "../src/services/reportService";
import { reportSheets } from "../src/lib/reportSheets";
import { taxReceiptLabel } from "../src/lib/saleReceiptText";

const row = (over: Partial<PeriodRow>): PeriodRow => ({
  period: "2026-12-20", sales: 0n, salesCost: 0n, service: 0n, topup: 0n, topupMargin: 0n, billProfit: 0n, otherIncome: 0n,
  expense: 0n, salary: 0n, shares: 0n, cashIn: 0n, cashOut: 0n, expSales: 0n, expService: 0n, expTopup: 0n, expGeneral: 0n,
  directSales: 0n, directService: 0n, directTopup: 0n, floatBought: 0n, stockBought: 0n,
  costOfSales: 0n, topupCost: 0n, taxCollected: 0n,
  ...over,
});

describe("tax in reports", () => {
  it("counts sales revenue ex-tax in both modes", () => {
    // EXCLUSIVE: 10,000 of goods + 5% tax on top = 10,500 paid.
    expect(saleRevenueExTax({ total: 10_500_00n, taxAmount: 500_00n })).toBe(10_000_00n);
    // INCLUSIVE: 10,500 paid, of which 500 is tax already inside the prices.
    expect(saleRevenueExTax({ total: 10_500_00n, taxAmount: 500_00n })).toBe(10_000_00n);
    // No tax: revenue is the total, as before.
    expect(saleRevenueExTax({ total: 10_500_00n, taxAmount: 0n })).toBe(10_500_00n);
  });

  it("keeps tax collected out of income and profit, and sums it across periods", () => {
    const day = row({ sales: 10_000_00n, salesCost: 6_000_00n, taxCollected: 500_00n });
    countCosts(day, false, false);
    const summary = incomeExpenseOf(day);
    expect(summary.inc.sales).toBe(10_000_00n);
    expect(summary.inc.total).toBe(10_000_00n);
    expect(summary.net).toBe(4_000_00n); // margin only; the 500 tax is not profit
    expect(sectionsOf(day)[0].profit).toBe(4_000_00n);

    const total = addRow(row({ period: "Total" }), day);
    addRow(total, row({ sales: 2_000_00n, taxCollected: 100_00n }));
    expect(total.taxCollected).toBe(600_00n);
    expect(total.sales).toBe(12_000_00n);
  });

  it("adds the tax column to the sheet only once tax was collected", () => {
    const base = row({ sales: 10_000_00n, salesCost: 6_000_00n, taxCollected: 500_00n });
    countCosts(base, false, false);
    const totals = { ...base, ...incomeExpenseOf(base) };
    const report = {
      groupBy: "day" as const, settings: DEFAULT_REPORT_SETTINGS,
      shown: { sales: true, service: false, topup: false },
      totals, rows: [totals], stock: [], stockByBrand: false,
    };
    const [sheet] = reportSheets(report, "download");
    expect(sheet.rows[1].at(-1)).toBe("ကောက်ခံထားသော အခွန်");
    expect(sheet.rows[2].at(-1)).toBe(500);
    expect(sheet.rows[3].at(-1)).toBe(500);

    const noTax = { ...totals, taxCollected: 0n };
    const [plain] = reportSheets({ ...report, totals: noTax, rows: [noTax] }, "download");
    expect(plain.rows[1]).not.toContain("ကောက်ခံထားသော အခွန်");
  });
});

describe("tax receipt label", () => {
  it("names the tax and rate, marking inclusive tax as already included", () => {
    expect(taxReceiptLabel("အခွန်", 5, "EXCLUSIVE")).toBe("အခွန် 5%");
    expect(taxReceiptLabel("VAT", 2.5, "INCLUSIVE")).toBe("VAT 2.5% (ပါပြီး)");
    expect(taxReceiptLabel(null, 5, null)).toBe("အခွန် 5%");
    expect(taxReceiptLabel("အခွန်", 0, "EXCLUSIVE")).toBe("အခွန်");
  });
});
