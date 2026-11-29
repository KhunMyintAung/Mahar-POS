import { describe, expect, it } from "vitest";
import { otherExpenseLabel, otherIncomeLabel } from "@/lib/incomeLabels";

describe("other income labels", () => {
  it("does not call non-POS income today's income", () => {
    expect(otherIncomeLabel("today")).toBe("Other income today");
    expect(otherIncomeLabel("today")).not.toMatch(/Today's [Ii]ncome/);
    expect(otherExpenseLabel("today")).toBe("Other expense today");
  });
});
