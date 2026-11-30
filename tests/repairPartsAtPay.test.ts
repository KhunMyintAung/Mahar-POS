import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  moveStock: vi.fn(),
  audit: vi.fn(),
  tracked: new Set<string>(),
}));

vi.mock("@/services/stockService", () => ({ moveStock: mocks.moveStock }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/services/serialService", () => ({ trackedItemIds: async () => mocks.tracked }));

import { pickedParts, type CostDraft } from "@/lib/repairCostItems";
import { takeRepairParts } from "@/services/repairPartsService";

function tx(status = "IN_PROGRESS") {
  return {
    repairJob: {
      findFirst: vi.fn(async () => ({
        id: "job1", jobNo: "MS1500", status, branchId: "br1", customerName: "Ko Aung", problem: "Screen",
      })),
    },
  } as never;
}

beforeEach(() => {
  mocks.moveStock.mockReset();
  mocks.audit.mockReset();
  mocks.tracked = new Set();
  mocks.moveStock.mockImplementation(async (_tx: unknown, o: { itemId: string; quantity: number }) => ({
    item: { name: `Item ${o.itemId}` }, qtyAfter: 10 + o.quantity,
  }));
});

describe("picked repair parts", () => {
  it("counts one per picked stock line and ignores typed lines and voided ones", () => {
    const lines = [
      { id: "1", name: "Redmi Note 8 LCD", amount: "15000", itemId: "lcd" },
      { id: "2", name: "Labour", amount: "5000" },
      { id: "3", name: "Redmi Note 8 LCD", amount: "15000", itemId: "lcd" },
      { id: "4", name: "Battery", amount: "8000", itemId: "bat" },
    ] as CostDraft[];
    expect(pickedParts(lines)).toEqual([{ itemId: "lcd", quantity: 2 }, { itemId: "bat", quantity: 1 }]);
    // Void = the line leaves the form, so nothing goes out for it.
    expect(pickedParts(lines.filter((l) => l.id !== "4"))).toEqual([{ itemId: "lcd", quantity: 2 }]);
    expect(pickedParts([])).toEqual([]);
  });

  it("takes the parts out of stock only when the payment is saved, linked to the job", async () => {
    const t = tx();
    const taken = await takeRepairParts(t, {
      businessId: "b1", userId: "u1", jobId: "job1",
      parts: [{ itemId: "lcd", quantity: 1 }, { itemId: "lcd", quantity: 1 }, { itemId: "bat", quantity: 1 }],
    });
    expect(mocks.moveStock).toHaveBeenCalledTimes(2);
    expect(mocks.moveStock).toHaveBeenCalledWith(t, expect.objectContaining({
      itemId: "lcd", branchId: "br1", type: "REPAIR_USE", quantity: -2, refType: "REPAIR", refId: "job1",
    }));
    expect(taken.map((p) => [p.itemId, p.quantity])).toEqual([["lcd", 2], ["bat", 1]]);
    expect(mocks.audit).toHaveBeenCalledTimes(2);
  });

  it("does nothing when no part was picked", async () => {
    const t = tx();
    expect(await takeRepairParts(t, { businessId: "b1", userId: "u1", jobId: "job1", parts: [] })).toEqual([]);
    expect(mocks.moveStock).not.toHaveBeenCalled();
  });

  it.each(["DELIVERED", "CANCELLED"])("refuses a %s job", async (status) => {
    await expect(takeRepairParts(tx(status), {
      businessId: "b1", userId: "u1", jobId: "job1", parts: [{ itemId: "lcd", quantity: 1 }],
    })).rejects.toMatchObject({ status: 422 });
    expect(mocks.moveStock).not.toHaveBeenCalled();
  });

  it("refuses an IMEI-tracked phone as a part", async () => {
    mocks.tracked = new Set(["phone"]);
    await expect(takeRepairParts(tx(), {
      businessId: "b1", userId: "u1", jobId: "job1", parts: [{ itemId: "phone", quantity: 1 }],
    })).rejects.toMatchObject({ status: 422 });
    expect(mocks.moveStock).not.toHaveBeenCalled();
  });
});
