import { describe, expect, it, vi } from "vitest";

// The pure helpers under test need no database; without this the import pulls in
// the Prisma client, which is not generated in every checkout.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import {
  DEFAULT_TELEGRAM_REPORTS,
  dueDailyReportDate,
  formatDailyReport,
  formatReportDate,
  normalizeShopClock,
  parseTelegramReports,
  type DailyReportFigures,
  type TelegramReports,
} from "@/lib/telegramReports";

describe("telegram reports settings", () => {
  it("falls back to safe defaults", () => {
    expect(parseTelegramReports(undefined)).toEqual(DEFAULT_TELEGRAM_REPORTS);
    expect(parseTelegramReports({ dailyTime: "25:99" }).dailyTime).toBe("21:00");
    expect(parseTelegramReports({ dailyTime: "24:00" }).dailyTime).toBe("21:00");
    expect(parseTelegramReports({ lastDailySent: "20/12/2026" }).lastDailySent).toBeNull();
    expect(parseTelegramReports({ lastDailySent: "2026-02-30" }).lastDailySent).toBeNull();
  });

  it("keeps valid chats and drops empty ones", () => {
    const cfg = parseTelegramReports({
      enabled: true, botToken: "x", dailyTime: "20:30",
      targets: [{ chatId: " -1001234567890 ", name: "Staff", live: true, daily: false }, { chatId: "", name: "blank", live: true, daily: true }],
    });
    expect(cfg.dailyTime).toBe("20:30");
    expect(cfg.targets).toEqual([{ chatId: "-1001234567890", name: "Staff", live: true, daily: false }]);
  });

  it("merges a chat listed twice so it is not sent everything twice", () => {
    const cfg = parseTelegramReports({
      targets: [
        { chatId: "123", name: "Owner", live: true, daily: false },
        { chatId: "123", name: "", live: false, daily: true },
        { chatId: "456", name: "Staff", live: false, daily: true },
      ],
    });
    expect(cfg.targets).toEqual([
      { chatId: "123", name: "Owner", live: true, daily: true },
      { chatId: "456", name: "Staff", live: false, daily: true },
    ]);
  });
});

const dueCfg = (patch: Partial<TelegramReports> = {}): TelegramReports => ({
  ...DEFAULT_TELEGRAM_REPORTS,
  enabled: true,
  botToken: "x",
  dailyTime: "21:00",
  targets: [{ chatId: "123", name: "Owner", live: false, daily: true }],
  lastDailySent: "2026-12-19",
  ...patch,
});

describe("which day's report is due", () => {
  it("sends today's once the time has come, and not before", () => {
    expect(dueDailyReportDate(dueCfg(), "2026-12-20", "20:59")).toBeNull();
    expect(dueDailyReportDate(dueCfg(), "2026-12-20", "21:00")).toBe("2026-12-20");
    expect(dueDailyReportDate(dueCfg(), "2026-12-20", "23:59")).toBe("2026-12-20");
  });

  it("never sends the same day twice, even if the time is moved earlier", () => {
    const sent = dueCfg({ lastDailySent: "2026-12-20", dailyTime: "09:00" });
    expect(dueDailyReportDate(sent, "2026-12-20", "22:00")).toBeNull();
  });

  it("sends a missed day as yesterday's report instead of losing it", () => {
    // Last sent on the 18th, server down at 21:00 on the 19th, back on the 20th.
    const missed = dueCfg({ lastDailySent: "2026-12-18" });
    expect(dueDailyReportDate(missed, "2026-12-20", "09:00")).toBe("2026-12-19");
    // Even after today's time: yesterday first, then today on the next tick.
    expect(dueDailyReportDate(missed, "2026-12-20", "21:30")).toBe("2026-12-19");
    expect(dueDailyReportDate({ ...missed, lastDailySent: "2026-12-19" }, "2026-12-20", "21:30")).toBe("2026-12-20");
  });

  it("only ever catches up the most recent missed day", () => {
    expect(dueDailyReportDate(dueCfg({ lastDailySent: "2026-12-01" }), "2026-12-20", "09:00")).toBe("2026-12-19");
  });

  it("does not send yesterday's report when the bot has never sent one", () => {
    const fresh = dueCfg({ lastDailySent: null });
    expect(dueDailyReportDate(fresh, "2026-12-20", "09:00")).toBeNull();
    expect(dueDailyReportDate(fresh, "2026-12-20", "21:00")).toBe("2026-12-20");
  });

  it("stays quiet when off, when no chat wants the daily report, or ahead of the clock", () => {
    expect(dueDailyReportDate(dueCfg({ enabled: false }), "2026-12-20", "22:00")).toBeNull();
    expect(dueDailyReportDate(dueCfg({ targets: [{ chatId: "1", name: "", live: true, daily: false }] }), "2026-12-20", "22:00")).toBeNull();
    expect(dueDailyReportDate(dueCfg({ lastDailySent: "2026-12-21" }), "2026-12-20", "22:00")).toBeNull();
  });

  it("reads a midnight printed as 24:00 as the start of the new day", () => {
    expect(normalizeShopClock("24:00")).toBe("00:00");
    expect(normalizeShopClock("21:05")).toBe("21:05");
    expect(dueDailyReportDate(dueCfg(), "2026-12-20", "24:00")).toBeNull();
  });
});

const figures = (patch: Partial<DailyReportFigures> = {}): DailyReportFigures => ({
  businessName: "Mahar Shwe Mobile",
  branchName: null,
  date: "2026-12-20",
  currency: "MMK",
  shown: { sales: true, service: true },
  // Minor units: 1,234,567.89 of sales, and so on.
  income: { sales: 123_456_789n, service: 50_000_00n, other: 25_050n },
  expense: { sales: 80_000_00n, service: 10_000_00n, bill: 2_000_00n, other: 3_000_00n },
  repairs: { received: 7, finished: 5 },
  wallets: [
    { name: "Cash", currency: "MMK", balance: 999_999_00n },
    { name: "THB float", currency: "THB", balance: 1_234_56n },
  ],
  creditOutstanding: 0n,
  payableOutstanding: 40_000_00n,
  ...patch,
});

describe("daily report text", () => {
  it("heads the report with the shop, the date as DD/MM/YYYY and the branch scope", () => {
    const text = formatDailyReport(figures());
    const lines = text.split("\n");
    expect(lines[0]).toBe("<b>နေ့စဉ် အစီရင်ခံစာ - Mahar Shwe Mobile</b>");
    expect(lines[1]).toBe("20/12/2026 - ဆိုင်ခွဲ အားလုံး");
    expect(formatDailyReport(figures({ branchName: "Main" })).split("\n")[1]).toBe("20/12/2026 - Main");
    expect(formatReportDate("2026-01-05")).toBe("05/01/2026");
  });

  it("has no emojis", () => {
    expect(formatDailyReport(figures())).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u);
  });

  it("converts minor units, groups thousands and puts the currency on every amount", () => {
    const text = formatDailyReport(figures());
    expect(text).toContain("အရောင်း");
    expect(text).toContain("1,234,567.89 MMK");
    expect(text).toContain("<blockquote><pre>");
    expect(text).toContain("250.50 MMK");
    expect(text).toContain("THB float");
    expect(text).toContain("1,234.56 THB");
    for (const amountLine of text.split("\n").filter((l) => /[\d,]+(\.\d+)? (MMK|THB)/.test(l))) {
      expect(amountLine, amountLine).toMatch(/ (MMK|THB)(<\/b>(<\/blockquote>)?|<\/pre><\/blockquote>)?$/);
    }
  });

  it("adds up as printed: lines to totals, totals to net profit", () => {
    const text = formatDailyReport(figures());
    // Income 1,234,567.89 + 50,000 + 250.50; expense 80,000 + 10,000 + 5,000.
    expect(text).toContain("ဝင်ငွေ စုစုပေါင်း");
    expect(text).toContain("1,284,818.39 MMK");
    expect(text).toContain("95,000 MMK");
    expect(text).toContain("<b>အသားတင် အမြတ်: 1,189,818.39 MMK</b>");
  });

  it("labels the expense side as costs, not as the part's takings again", () => {
    const text = formatDailyReport(figures());
    expect(text).toContain("အရောင်း ကုန်ကျစရိတ်");
    expect(text).toContain("ဝန်ဆောင်မှု ကုန်ကျစရိတ်");
  });

  it("names a loss as a loss, without a minus sign as well", () => {
    const text = formatDailyReport(figures({
      income: { sales: 10_000_00n, service: 0n, other: 0n },
      expense: { sales: 12_500_50n, service: 0n, bill: 0n, other: 0n },
    }));
    expect(text).toContain("<b>အသားတင် အရှုံး: 2,500.50 MMK</b>");
    expect(text).not.toContain("-2,500.50");
  });

  it("leaves out a part the shop does not run, its money already in Other", () => {
    const text = formatDailyReport(figures({
      shown: { sales: true, service: false },
      income: { sales: 100_00n, service: 999_00n, other: 50_00n },
      expense: { sales: 60_00n, service: 999_00n, bill: 0n, other: 10_00n },
    }));
    expect(text).not.toContain("ဝန်ဆောင်မှု");
    expect(text).toContain("150 MMK");
    expect(text).toContain("<b>အသားတင် အမြတ်: 80 MMK</b>");
  });

  it("shows repairs and both outstanding balances, even when one is zero", () => {
    const text = formatDailyReport(figures());
    expect(text).toContain("လက်ခံ");
    expect(text).toMatch(/ပြီး\s+5/);
    expect(text).toContain("ဖောက်သည် အကြွေး");
    expect(text).toContain("0 MMK");
    expect(text).toContain("40,000 MMK");
    expect(formatDailyReport(figures({ wallets: [] }))).toContain("Wallet မရှိပါ");
  });

  it("writes a THB shop's report in Thai and a USD shop's in English", () => {
    const th = formatDailyReport(figures({ currency: "THB" }));
    expect(th.split("\n")[1]).toBe("20/12/2026 - ทุกสาขา");
    expect(th).toContain("รวมรายรับ");
    expect(th).toContain("1,284,818.39 THB");
    expect(th).not.toMatch(/[က-႟]/);
    const en = formatDailyReport(figures({ currency: "USD" }));
    expect(en.split("\n")[1]).toBe("20/12/2026 - All branches");
    expect(en).toContain("<b>Net profit: 1,189,818.39 USD</b>");
    expect(en).not.toMatch(/[က-႟]/);
  });
});
