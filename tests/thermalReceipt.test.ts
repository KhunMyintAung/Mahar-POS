import { describe, expect, it } from "vitest";
import { buildTextReceipt, buildTextRepair, centre, columnsForPaper, deviceTextColumns, row, wrap, WIDTH_58MM, WIDTH_80MM } from "@/lib/thermalReceipt";
import type { RepairVoucherData } from "@/components/RepairVoucher";
import type { ReceiptData } from "@/components/SaleReceipt";

/** A thermal printer lays out nothing for us: every line is exactly as wide as we count
 *  it. So the counting is what these tests are about. */

const sale: ReceiptData = {
  txnNo: "SAL-000012",
  at: "2026-08-13T07:20:00.000Z",
  shopName: "Mahar Shwe Mobile",
  shopPhone: "09-123456789",
  customerName: undefined,
  cashierName: "Cashier",
  lines: [
    { name: "Coca Cola 330ml", quantity: 2, unitPrice: 800 },
    { name: "Rice 5kg", quantity: 1, unitPrice: 14000 },
  ],
  subtotal: 15600,
  discount: 0,
  total: 15600,
  paid: 20000,
  change: 4400,
  credit: 0,
};

describe("row", () => {
  it("puts the amount hard against the right edge", () => {
    const line = row("Subtotal", "15,600");
    expect(line).toHaveLength(WIDTH_58MM);
    expect(line.endsWith("15,600")).toBe(true);
    expect(line.startsWith("Subtotal")).toBe(true);
  });

  it("shortens the name rather than the amount when they collide", () => {
    const line = row("A very long product name indeed", "1,234,567");
    expect(line).toHaveLength(WIDTH_58MM);
    // The number is what must survive intact: a price missing a digit is a wrong price.
    expect(line.endsWith("1,234,567")).toBe(true);
  });
});

describe("wrap", () => {
  it("breaks a long name across lines, none wider than the roll", () => {
    const lines = wrap("Samsung Galaxy A54 Tempered Glass Screen Protector", WIDTH_58MM);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_58MM);
    expect(lines.join(" ")).toBe("Samsung Galaxy A54 Tempered Glass Screen Protector");
  });

  it("cuts a single word that cannot fit at all", () => {
    expect(wrap("A".repeat(40), WIDTH_58MM)).toEqual(["A".repeat(32)]);
  });
});

describe("centre", () => {
  it("never runs past the roll", () => {
    expect(centre("Mahar Shwe Mobile").length).toBeLessThanOrEqual(WIDTH_58MM);
    expect(centre("X".repeat(40))).toHaveLength(WIDTH_58MM);
  });
});

describe("buildTextReceipt", () => {
  const text = buildTextReceipt(sale);
  const lines = text.split("\n");

  it("names every item with its quantity and price", () => {
    expect(text).toContain("Coca Cola 330ml");
    expect(lines.some((l) => l.includes("2 x 800") && l.trim().endsWith("1,600"))).toBe(true);
    expect(text).toContain("Rice 5kg");
    expect(lines.some((l) => l.includes("1 x 14,000") && l.trim().endsWith("14,000"))).toBe(true);
  });

  it("carries the totals a customer checks", () => {
    expect(lines.some((l) => l.startsWith("TOTAL") && l.endsWith("15,600"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Paid") && l.endsWith("20,000"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Change") && l.endsWith("4,400"))).toBe(true);
  });

  it("leaves out what did not happen", () => {
    expect(text).not.toContain("Discount");
    expect(text).not.toContain("Owing");
    expect(text).not.toContain("Customer:");
  });

  it("keeps every line inside the roll", () => {
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_58MM);
  });

  it("feeds past the tear-off edge at the end", () => {
    expect(lines.slice(-3).every((l) => l === "")).toBe(true);
  });

  it("shows what is still owed on a credit sale", () => {
    const credit = buildTextReceipt({ ...sale, paid: 5000, change: 0, credit: 10600 });
    expect(credit).toContain("Owing");
    expect(credit.split("\n").some((l) => l.endsWith("10,600"))).toBe(true);
  });
});

/** The paper choice lives in this device's localStorage, the same key Settings writes. */
function withPaper(paper: "58" | "80" | null, run: () => void) {
  const previous = globalThis.localStorage;
  const stored = new Map<string, string>();
  if (paper) stored.set("mahar.paperWidth", paper);
  globalThis.localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
    clear: () => stored.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  try {
    run();
  } finally {
    if (previous) globalThis.localStorage = previous;
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
}

describe("RawBT paper width", () => {
  const ticket: RepairVoucherData = {
    jobNo: "MS0012",
    at: "2026-11-28T05:39:00.000Z",
    shopName: "testshop",
    customerName: "Ko Aung",
    deviceBrand: "Vivo",
    deviceModel: "Y17s",
    problem: "No display",
    status: "RECEIVED",
    estimatedCost: 25000,
    finalCost: 0,
    paidAmount: 5000,
  };

  it("keeps 32 columns on 58mm and uses 48 on 80mm", () => {
    expect(columnsForPaper(58)).toBe(WIDTH_58MM);
    expect(columnsForPaper(80)).toBe(WIDTH_80MM);
    expect(WIDTH_80MM).toBeGreaterThanOrEqual(42);
    expect(WIDTH_80MM).toBeLessThanOrEqual(48);

    withPaper("58", () => {
      expect(deviceTextColumns()).toBe(WIDTH_58MM);
      const text = buildTextReceipt(sale);
      for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(WIDTH_58MM);
      expect(text.split("\n").some((line) => line.startsWith("TOTAL") && line.length === WIDTH_58MM)).toBe(true);
    });

    withPaper("80", () => {
      expect(deviceTextColumns()).toBe(WIDTH_80MM);
      const text = buildTextReceipt(sale);
      const lines = text.split("\n");
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
      const total = lines.find((line) => line.startsWith("TOTAL"));
      expect(total).toHaveLength(WIDTH_80MM);
      expect(total?.endsWith("15,600")).toBe(true);
      expect(text).toContain("Coca Cola 330ml");
      expect(text).toContain("Rice 5kg");
    });

    withPaper(null, () => {
      expect(deviceTextColumns()).toBe(WIDTH_58MM);
    });
  });

  it("lets an explicit width override the device, so a caller can still force 58mm", () => {
    withPaper("80", () => {
      const narrow = buildTextReceipt(sale, WIDTH_58MM);
      expect(narrow.split("\n").some((line) => line.startsWith("TOTAL") && line.length === WIDTH_58MM)).toBe(true);
      const wide = buildTextReceipt(sale, WIDTH_80MM);
      expect(wide.split("\n").some((line) => line.startsWith("TOTAL") && line.length === WIDTH_80MM)).toBe(true);
    });
  });

  it("lays a repair ticket out at the same device width, in one slip", () => {
    withPaper("80", () => {
      const text = buildTextRepair(ticket);
      expect(text).toContain("MS0012");
      expect(text).toContain("Vivo Y17s");
      expect(text).toContain("No display");
      expect(text).toContain("25,000");
      expect(text).toContain("5,000");
      const lines = text.split("\n");
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
      expect(lines.some((line) => line.startsWith("Estimated") && line.length === WIDTH_80MM && line.endsWith("25,000"))).toBe(true);
      expect(text.match(/Thank you/g)?.length).toBe(1);
    });
    withPaper("58", () => {
      const text = buildTextRepair(ticket);
      for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(WIDTH_58MM);
    });
  });
});
