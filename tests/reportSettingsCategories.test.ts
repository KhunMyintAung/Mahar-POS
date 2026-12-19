import { describe, expect, it } from "vitest";
import { parseReportSettings } from "../src/services/reportService";

describe("generalExpenseCategories", () => {
  it("defaults empty for old saved settings (all categories count)", () => {
    expect(parseReportSettings({ generalExpenseTo: "general" }).generalExpenseCategories).toEqual([]);
    expect(parseReportSettings(undefined).generalExpenseCategories).toEqual([]);
  });
  it("keeps shop order, trims and dedupes case-insensitively", () => {
    const s = parseReportSettings({ generalExpenseCategories: [" ဆိုင်ခန်းခ ", "မီးဖိုး", "ဆိုင်ခန်းခ", "", 3] });
    expect(s.generalExpenseCategories).toEqual(["ဆိုင်ခန်းခ", "မီးဖိုး"]);
  });
});
