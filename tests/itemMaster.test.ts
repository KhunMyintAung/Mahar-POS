import { describe, expect, it, vi } from "vitest";
import type { Tx } from "@/lib/prisma";
import {
  findItemByCode, itemLabelHtml, itemLabelsHtml, itemMatchesQuery, itemTextSearch, labelCalibration, labelCopies, parseBarcodeList, parseTagList, scanDeduction, stickerCode, stickerName, stickerPrice, stickerRows, autoBarcode,
} from "@/lib/itemMaster";
import { addBarcode, assertBarcodeFree, setExtraBarcodes, setModelTags } from "@/services/itemAliasService";

const lcd = {
  id: "lcd",
  name: "TL BLACK TFT full spare glass for several Oppo and Realme phones",
  sku: "LCD-TL",
  barcode: "1111111111111",
  extraBarcodes: ["2222222222222"],
  labelName: "Oppo F19 / Reno 4 (TL BLACK TFT)",
  compatibleModels: ["Oppo F19", "F19S", "F21 Pro 5G", "Reno 4", "Realme 8 Pro"],
  stock: 14,
};

describe("master item search, stickers and barcodes", () => {
  it("finds the one item from any phone it fits, and shows that item's stock", () => {
    expect(itemMatchesQuery("Realme 8 Pro", lcd)).toBe(true);
    expect(itemMatchesQuery("f19s", lcd)).toBe(true);
    expect(itemMatchesQuery("reno 4", lcd)).toBe(true);
    expect(itemMatchesQuery("oppo f21 pro", lcd)).toBe(true);
    expect(itemMatchesQuery("Galaxy S22", lcd)).toBe(false);
    expect(lcd.stock).toBe(14);
  });

  it("asks the item list to search tags and extra barcodes", () => {
    const where = itemTextSearch("Realme 8 Pro");
    const words = where.AND.map((part) => part.OR.some((clause) => "modelTags" in clause));
    expect(words.every(Boolean)).toBe(true);
    expect(JSON.stringify(where)).toContain("barcodes");
    expect(JSON.stringify(where)).toContain("labelName");
  });

  it("prints the short label name on the sticker", () => {
    expect(stickerName(lcd)).toBe("Oppo F19 / Reno 4 (TL BLACK TFT)");
    expect(stickerName({ name: "LCD", labelName: "  " })).toBe("LCD");
    const html = itemLabelHtml(lcd);
    expect(html).toContain("Oppo F19 / Reno 4 (TL BLACK TFT)");
    expect(html).toContain("1111111111111");
    expect(html).not.toContain(lcd.name);
    expect(html).toContain("size: 50mm 20mm");
    expect(html).toContain("width: 50mm");
    expect(html).not.toContain("80mm");
  });

  it("prints one 50x20 label exact size, centred name, IMEI code and price", () => {
    const html = itemLabelsHtml(
      [{ name: "Tecno Go 3 4GB 128", barcode: "3551908727128", sellingPrice: "64000000" }],
      { sizeId: "50x20", copies: 2, autoPrint: false, gapMm: 2 },
    );
    expect(html).toContain("@page { size: 50mm 20mm; margin: 0; }");
    expect(html).toContain(".label { width: 50mm; height: 20mm;");
    expect(html).toContain("text-align: center");
    expect(html).toContain("Tecno Go 3 4GB 128");
    expect(html).toContain("3551908727128");
    expect(html).toContain("640,000 KS");
    expect(html).toContain(".label + .label { margin-top: 2mm; }");
    expect(html.match(/<section class="label">/g)).toHaveLength(2);
    expect(html).not.toContain("80mm");
  });

  it("calibrates gap and offset, clamped, into the label html", () => {
    expect(labelCalibration({ gapMm: "3.5", offsetMm: "-1.5" })).toEqual({ gapMm: 3.5, offsetMm: -1.5 });
    expect(labelCalibration({ gapMm: 99, offsetMm: -99 })).toEqual({ gapMm: 10, offsetMm: -10 });
    expect(labelCalibration(null)).toEqual({ gapMm: 2, offsetMm: 0 });
    const html = itemLabelsHtml([{ name: "Test", barcode: "123456" }],
      { sizeId: "50x20", copies: 2, autoPrint: false, gapMm: 3.5, offsetMm: -1.5 });
    expect(html).toContain(".label + .label { margin-top: 3.5mm; }");
    expect(html).toContain("transform: translateY(-1.5mm)");
  });

  it("prints a category with the sticker name, the chosen size, and the chosen number of each", () => {
    const glass = { name: "Tempered glass full name", labelName: "F19 Glass", barcode: "333" };
    const plain = { name: "Screw", labelName: "", barcode: null };
    const html = itemLabelsHtml([lcd, glass, plain], { sizeId: "80x40", copies: 2, autoPrint: false });
    expect(html).toContain("Oppo F19 / Reno 4 (TL BLACK TFT)");
    expect(html).toContain("F19 Glass");
    expect(html).toContain("Screw");
    expect(html).not.toContain(lcd.name);
    expect(html).not.toContain(glass.name);
    expect(html).toContain("size: 80mm 40mm");
    expect(html).toContain("width: 80mm");
    expect(html.match(/<section class="label">/g)).toHaveLength(6);
    expect(html).not.toContain("window.print");
    expect(html).toContain("data:image/svg+xml;base64,");
    expect(html).toContain('class="bars"');
    expect(labelCopies("0")).toBe(1);
    expect(labelCopies("12")).toBe(12);
    expect(labelCopies("99")).toBe(50);
  });

  it("prints the selling price and a barcode, and uses the SKU only when there is no barcode", () => {
    const html = itemLabelsHtml(
      [{ name: "Tempered glass full name", labelName: "F19 Glass", barcode: "8851234567890", sku: "GLASS", sellingPrice: "350000" }],
      { sizeId: "50x30", copies: 1, autoPrint: false },
    );
    expect(html).toContain("F19 Glass");
    expect(html).toContain("8851234567890");
    expect(html).toContain("3,500");
    expect(html).toContain('class="bars"');
    expect(html).toContain('class="price"');
    expect(html).not.toContain(">GLASS<");
    expect(stickerPrice("350050")).toBe("3,500.50 KS");
    expect(stickerPrice("")).toBe("");
    expect(stickerCode({ name: "x", barcode: " 885 ", sku: "GLASS" })).toBe("885");
    expect(stickerCode({ name: "x", barcode: "", sku: " GLASS " })).toBe("GLASS");
    expect(stickerCode({ name: "Screw", barcode: null, sku: null })).toBe(autoBarcode({ name: "Screw" }));

    const skuOnly = itemLabelsHtml(
      [{ name: "Screw", barcode: null, sku: "SCR-1", sellingPrice: "50000" }],
      { autoPrint: false },
    );
    expect(skuOnly).toContain("SCR-1");
    expect(skuOnly).toContain('class="bars"');
    expect(skuOnly).toContain("500");

    const plain = itemLabelsHtml([{ name: "Screw", barcode: "မဟာ", sku: "SCR-1", sellingPrice: "100" }], { autoPrint: false });
    expect(plain).toContain('class="bars"');
    expect(plain).toContain("SCR-1");
  });

  it.each([
    ["MMK", "KS"],
    ["THB", "BTH"],
    ["USD", "US"],
  ])("prints the shop's %s suffix on each sticker", (currency, suffix) => {
    const item = { name: "Vivo Y81", sku: "VIVOY8-0001", sellingPrice: "6800000" };
    const html = itemLabelsHtml([item], { currency, copies: 2, autoPrint: false });
    expect(html.split(`<div class="price">68,000 ${suffix}</div>`)).toHaveLength(3);
  });

  it("takes stock from the same item whichever sticker is scanned", () => {
    const items = [lcd];
    expect(findItemByCode(items, "1111111111111")?.id).toBe("lcd");
    expect(findItemByCode(items, "2222222222222")?.id).toBe("lcd");
    expect(scanDeduction(items, "1111111111111")).toEqual({ itemId: "lcd", quantity: -1 });
    expect(scanDeduction(items, "2222222222222")).toEqual({ itemId: "lcd", quantity: -1 });
    expect(scanDeduction(items, "999")).toBeNull();
  });

  it("reads model tags and extra barcodes from a comma list", () => {
    expect(parseTagList("Oppo F19, F19S, oppo f19, Reno 4")).toEqual(["Oppo F19", "F19S", "Reno 4"]);
    expect(parseBarcodeList("111, 222 333")).toEqual(["111", "222333"]);
  });
});

describe("saving tags and barcodes on the item", () => {
  it("keeps a second barcode beside the one the item already has", async () => {
    const tx = {
      item: {
        findFirst: vi.fn(async (args: { select?: { barcode?: boolean } }) => (
          args.select?.barcode ? { id: "lcd", barcode: "111", barcodes: [] } : null
        )),
      },
      itemBarcode: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
    };
    const saved = await addBarcode(tx as unknown as Tx, { businessId: "b", itemId: "lcd", code: "222" });
    expect(saved).toEqual({ barcode: "111", added: true });
    expect(tx.itemBarcode.create).toHaveBeenCalledWith({ data: { businessId: "b", itemId: "lcd", code: "222" } });
  });

  it("does not add a barcode that already belongs to this item", async () => {
    const tx = {
      item: { findFirst: vi.fn().mockResolvedValue({ id: "lcd", barcode: "111", barcodes: [{ code: "222" }] }) },
      itemBarcode: { create: vi.fn() },
    };
    const saved = await addBarcode(tx as unknown as Tx, { businessId: "b", itemId: "lcd", code: "222" });
    expect(saved.added).toBe(false);
    expect(tx.itemBarcode.create).not.toHaveBeenCalled();
  });

  it("refuses a barcode that is already on another item", async () => {
    const tx = {
      item: { findFirst: vi.fn().mockResolvedValue({ name: "Other LCD" }) },
      itemBarcode: { findFirst: vi.fn() },
    };
    await expect(assertBarcodeFree(tx as unknown as Tx, { businessId: "b", code: "111", itemId: "lcd" })).rejects.toThrow(/already on Other LCD/);
  });

  it("replaces the model tags and the extra barcodes", async () => {
    const tx = {
      item: { findFirst: vi.fn().mockResolvedValue(null) },
      itemBarcode: {
        findFirst: vi.fn().mockResolvedValue(null),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      itemModelTag: { deleteMany: vi.fn(), createMany: vi.fn() },
    };
    await setModelTags(tx as unknown as Tx, { businessId: "b", itemId: "lcd", names: ["Realme 8 Pro", "realme 8 pro", "Reno 4"] });
    expect(tx.itemModelTag.createMany).toHaveBeenCalledWith({
      data: [
        { businessId: "b", itemId: "lcd", name: "Realme 8 Pro" },
        { businessId: "b", itemId: "lcd", name: "Reno 4" },
      ],
    });
    await setExtraBarcodes(tx as unknown as Tx, { businessId: "b", itemId: "lcd", codes: ["222", "111"], primary: "111" });
    expect(tx.itemBarcode.createMany).toHaveBeenCalledWith({ data: [{ businessId: "b", itemId: "lcd", code: "222" }] });
  });

  it("prints name, price, then barcode; phones one IMEI label each, others auto barcode", () => {
    const phone = { id: "p1", name: "Tecno Go 3 4GB 128", barcode: "8850001", sku: "TEC-1", sellingPrice: "64000000", imeis: ["355190872712801", "355190872712819"] };
    expect(stickerRows([phone]).map((r) => r.imei)).toEqual(["355190872712801", "355190872712819"]);
    const html = itemLabelsHtml([phone], { sizeId: "50x20", copies: 1, autoPrint: false });
    expect(html.match(/<section class="label">/g)).toHaveLength(2);
    expect(html).toContain("355190872712801");
    expect(html).toContain("355190872712819");
    expect(html).not.toContain("8850001");
    const first = html.split('<section class="label">')[1];
    expect(first.indexOf("Tecno Go 3")).toBeLessThan(first.indexOf("640,000 KS"));
    expect(first.indexOf("640,000 KS")).toBeLessThan(first.indexOf('class="bars"'));
    expect(first.indexOf('class="bars"')).toBeLessThan(first.indexOf("355190872712801"));

    const noCode = { id: "abc-123", name: "Cover", barcode: null, sku: null, sellingPrice: "500000" };
    const auto = itemLabelsHtml([noCode], { autoPrint: false });
    expect(auto).toContain('class="bars"');
    expect(auto).toContain(autoBarcode(noCode));
    expect(stickerRows([noCode])).toHaveLength(1);
    // Scanning the auto barcode finds the same item again.
    expect(findItemByCode([noCode], autoBarcode(noCode))?.id).toBe("abc-123");
  });
});
