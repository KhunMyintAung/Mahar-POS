import { describe, expect, it } from "vitest";
import { buildTextReceipt, buildTextRepair, centre, columnsForPaper, deviceTextColumns, row, wrap, WIDTH_80MM } from "@/lib/thermalReceipt";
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
    expect(line).toHaveLength(WIDTH_80MM);
    expect(line.endsWith("15,600")).toBe(true);
    expect(line.startsWith("Subtotal")).toBe(true);
  });

  it("shortens the name rather than the amount when they collide", () => {
    const line = row("A very long product name indeed", "1,234,567");
    expect(line).toHaveLength(WIDTH_80MM);
    // The number is what must survive intact: a price missing a digit is a wrong price.
    expect(line.endsWith("1,234,567")).toBe(true);
  });
});

describe("wrap", () => {
  it("breaks a long name across lines, none wider than the roll", () => {
    const lines = wrap("Samsung Galaxy A54 Tempered Glass Screen Protector", WIDTH_80MM);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
    expect(lines.join(" ")).toBe("Samsung Galaxy A54 Tempered Glass Screen Protector");
  });

  it("hard-wraps a single word that cannot fit, dropping nothing", () => {
    const lines = wrap("A".repeat(60), WIDTH_80MM);
    expect(lines).toEqual(["A".repeat(WIDTH_80MM), "A".repeat(12)]);
    expect(lines.join("")).toBe("A".repeat(60));
  });

  it("keeps a long unspaced Burmese customer name whole", () => {
    const name = "ဒေါ်ခင်မာလာထွန်းမြင့်အောင်စိုးမိုးကျော်ဇင်မောင်မောင်သန်းထွန်းအောင်";
    const lines = wrap(`နာမည်: ${name}`, WIDTH_80MM);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
    expect(lines.join("").replace(/\s/g, "")).toContain(name);
  });
});

describe("centre", () => {
  it("never runs past the roll", () => {
    expect(centre("Mahar Shwe Mobile").length).toBeLessThanOrEqual(WIDTH_80MM);
    expect(centre("X".repeat(60))).toHaveLength(WIDTH_80MM);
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
    expect(lines.some((l) => l.startsWith("Total") && l.endsWith("15,600"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Paid") && l.endsWith("20,000"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Change") && l.endsWith("4,400"))).toBe(true);
  });

  it("leaves out what did not happen", () => {
    expect(text).not.toContain("Discount");
    expect(text).not.toContain("Owing");
    expect(text).not.toContain("Customer:");
  });

  it("keeps every line inside the roll", () => {
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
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

  it("uses 48 columns on the 80mm roll, and a stored 58mm choice does not narrow it", () => {
    expect(columnsForPaper()).toBe(WIDTH_80MM);
    expect(WIDTH_80MM).toBe(48);

    withPaper("58", () => {
      expect(deviceTextColumns()).toBe(WIDTH_80MM);
      const text = buildTextReceipt(sale);
      for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
      expect(text.split("\n").some((line) => line.startsWith("Total") && line.length === WIDTH_80MM)).toBe(true);
    });

    withPaper("80", () => {
      expect(deviceTextColumns()).toBe(WIDTH_80MM);
      const text = buildTextReceipt(sale);
      const lines = text.split("\n");
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
      const total = lines.find((line) => line.startsWith("Total"));
      expect(total).toHaveLength(WIDTH_80MM);
      expect(total?.endsWith("15,600")).toBe(true);
      expect(text).toContain("Coca Cola 330ml");
      expect(text).toContain("Rice 5kg");
    });

    withPaper(null, () => {
      expect(deviceTextColumns()).toBe(WIDTH_80MM);
    });
  });

  it("lays a repair ticket out at the roll width, in one slip", () => {
    withPaper("58", () => {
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
  });
});

describe("buildTextRepair customer name", () => {
  it("prints a long Burmese and a long English name in full, inside the roll", () => {
    const base: RepairVoucherData = {
      jobNo: "MS0099", at: "2026-11-28T05:39:00.000Z", shopName: "Mahar Shwe Mobile",
      deviceBrand: "Vivo", deviceModel: "Y17s", problem: "No display", status: "RECEIVED",
      estimatedCost: 25000, finalCost: 0, paidAmount: 5000,
    };
    for (const customerName of [
      "ဒေါ်ခင်မာလာထွန်းမြင့်အောင်စိုးမိုးကျော်ဇင်မောင်မောင်သန်းထွန်းအောင်",
      "Daw Khin Mar Lar Tun Myint Aung Soe Moe Kyaw Zin Maung Maung Than Tun Aung",
    ]) {
      const text = buildTextRepair({ ...base, customerName });
      for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(WIDTH_80MM);
      expect(text.replace(/\s/g, "")).toContain(customerName.replace(/\s/g, ""));
    }
  });
});
