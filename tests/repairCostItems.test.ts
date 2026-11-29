import { describe, expect, it } from "vitest";
import {
  applyStockCost, costItemsPayload, costLineError, linesFromJob, mergeServerLines,
  normalizeCostItems, sumCostItems,
} from "@/lib/repairCostItems";

describe("repair cost lines", () => {
  it("keeps every line that was added, instead of only the last one", () => {
    const items = normalizeCostItems([
      { id: "a", name: "LCD", amount: "15000" },
      { id: "b", name: "Battery", amount: "8000" },
      { name: "Labour", amount: "5000" },
    ]);
    expect(items.map((item) => item.name)).toEqual(["LCD", "Battery", "Labour"]);
    expect(sumCostItems(items)).toBe(2800000n);
    expect(new Set(items.map((item) => item.id)).size).toBe(3);
  });

  it("sends the whole list, and skips a blank row", () => {
    const payload = costItemsPayload([
      { id: "1", name: "LCD", amount: "15,000" },
      { id: "2", name: "", amount: "" },
      { id: "3", name: "Battery", amount: "8000" },
    ]);
    expect(payload).toEqual([
      { id: "1", name: "LCD", amount: "15000" },
      { id: "3", name: "Battery", amount: "8000" },
    ]);
  });

  it("asks for a name and an amount before a half-filled line is saved", () => {
    expect(costLineError([{ id: "1", name: "", amount: "1000" }])).toBe("Name each cost item");
    expect(costLineError([{ id: "1", name: "LCD", amount: "" }])).toBe("Enter an amount for each cost item");
    expect(costLineError([{ id: "1", name: "LCD", amount: "1000" }])).toBe("");
  });

  it("opens an old single total as one editable line", () => {
    const lines = linesFromJob([], "250000");
    expect(lines).toHaveLength(1);
    expect(lines[0].name).toBe("Parts");
    expect(lines[0].amount).toBe("2500");
    expect(lines[0].synthetic).toBe(true);
  });

  it("opens stored lines as themselves", () => {
    const lines = linesFromJob(
      [{ id: "a", name: "LCD", amount: "1500000" }, { id: "b", name: "Battery", amount: "800000" }],
      "999",
    );
    expect(lines.map((line) => [line.name, line.amount])).toEqual([["LCD", "15000"], ["Battery", "8000"]]);
  });

  it("keeps a line typed in this visit when stock lines come back", () => {
    const merged = mergeServerLines(
      [{ id: "s1", name: "Parts", amount: "500000" }, { id: "s2", name: "LCD", amount: "300000" }],
      [
        { id: "old", name: "Parts", amount: "4000", pending: true, synthetic: true },
        { id: "typed", name: "Battery", amount: "2000", pending: true },
      ],
    );
    expect(merged.map((line) => line.name)).toEqual(["Parts", "LCD", "Battery"]);
    expect(merged.find((line) => line.name === "Parts")?.amount).toBe("5000");
  });
});

describe("stock takes append a cost line", () => {
  it("adds the next part beside the one already there", () => {
    const first = applyStockCost([], 0n, { name: "LCD", unitAmount: 150000n, count: 1, direction: "add" });
    const second = applyStockCost(first.items, first.partsCost, { name: "Battery", unitAmount: 80000n, count: 1, direction: "add" });
    expect(second.items.map((item) => item.name)).toEqual(["LCD", "Battery"]);
    expect(second.partsCost).toBe(230000n);
  });

  it("keeps an old total and puts the new part after it", () => {
    const next = applyStockCost([], 500000n, { name: "LCD", unitAmount: 100000n, count: 1, direction: "add" });
    expect(next.items.map((item) => [item.name, item.amount])).toEqual([
      ["Parts", "500000"],
      ["LCD", "100000"],
    ]);
    expect(next.partsCost).toBe(600000n);
  });

  it("removes one line and leaves the others", () => {
    const added = applyStockCost(
      [{ id: "a", name: "LCD", amount: "100" }, { id: "b", name: "Battery", amount: "40" }],
      140n,
      { name: "LCD", unitAmount: 100n, count: 1, direction: "remove" },
    );
    expect(added.items.map((item) => item.name)).toEqual(["Battery"]);
    expect(added.partsCost).toBe(40n);
  });
});
