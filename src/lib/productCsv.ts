/** Reading a product list out of a CSV.
 *
 *  Parsing and checking only — nothing here touches the database, so the awkward parts can
 *  be tested against the files shops actually have: quoted names with commas in them,
 *  prices written "1,500", a stray blank line at the end, a BOM from Excel.
 *
 *  Every row is reported, good or bad. A shop importing two hundred products needs to see
 *  which four are wrong and why, not a single "import failed".
 */

export interface ParsedProduct {
  row: number;
  name: string;
  model: string;
  variant: string;
  sku: string;
  barcode: string;
  category: string;
  /** Under the category, e.g. Accessory → Earphone, Phone → Second. Empty for none. */
  subCategory: string;
  /** pcs, box, kg… Empty leaves an existing item's unit as it is. */
  unit: string;
  costPrice: string;
  sellingPrice: string;
  /** Stock on hand. Null when the cell is empty: an existing item keeps the stock it has,
   *  a new one starts at 0. */
  quantity: number | null;
  minStock: number;
  /** Best before as YYYY-MM-DD, or null when the cell is empty (an existing item keeps its own). */
  expiresAt: string | null;
  /** Which of cost, price and min stock the row actually filled in. An existing item keeps
   *  the value of any it left empty, rather than having it zeroed. */
  given: { costPrice: boolean; sellingPrice: boolean; minStock: boolean };
}

export interface RejectedRow {
  row: number;
  /** Kept so the person can see the line they need to fix. */
  raw: string;
  reason: string;
}

export interface ParsedCsv {
  products: ParsedProduct[];
  rejected: RejectedRow[];
  /** Header names that were not recognised, so a mis-titled column is visible rather than
   *  silently ignored. */
  unknownColumns: string[];
}

/** Split one CSV line, honouring quotes and doubled quotes inside them. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

/** Which of our fields a header names.
 *
 *  Several spellings each, because the file usually comes out of whatever the shop used
 *  before and nobody should have to rename columns to import their own products.
 */
const COLUMNS: Record<string, string[]> = {
  name: ["name", "product", "product name", "product_name", "item", "item name", "title", "အမည်", "ပစ္စည်းအမည်"],
  model: ["model", "model name", "မော်ဒယ်"],
  variant: ["variant", "storage / color", "gb / color", "အမျိုးကွဲ"],
  sku: ["sku", "code", "item code", "product code", "barcode2"],
  barcode: ["barcode", "bar code", "ean", "upc"],
  category: ["category", "group", "type", "main category", "အမျိုးအစား"],
  subCategory: ["sub category", "subcategory", "sub_category", "sub-category", "sub", "အမျိုးအစားခွဲ", "အမျိုးအစား ခွဲ"],
  unit: ["unit", "uom", "unit of measure", "ယူနစ်"],
  costPrice: ["cost", "cost price", "cost_price", "buy price", "purchase price", "ဝယ်ဈေး"],
  sellingPrice: ["price", "selling price", "selling_price", "sell price", "sale price", "retail", "ရောင်းဈေး", "ဈေးနှုန်း"],
  quantity: ["quantity", "qty", "stock", "stock quantity", "stock_quantity", "on hand", "stock on hand", "လက်ကျန်", "အရေအတွက်"],
  minStock: ["min stock", "min_stock", "minimum stock", "low stock", "low_stock_alert", "reorder"],
  expiresAt: ["expiry", "expiry date", "expiry_date", "expire", "expires", "exp", "exp date", "best before", "bbd", "သက်တမ်းကုန်ရက်"],
};

function fieldFor(header: string): string | null {
  const clean = header.trim().toLowerCase().replace(/\s+/g, " ");
  for (const [field, names] of Object.entries(COLUMNS)) {
    if (names.includes(clean)) return field;
  }
  return null;
}

/** A price as a shop writes it: "1500", "1,500", "1500.00", or empty for nothing. */
export function readAmount(raw: string): string | null {
  const clean = raw.replace(/[,\s]/g, "");
  if (!clean) return "0";
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return clean;
}

function readCount(raw: string): number | null {
  const clean = raw.replace(/[,\s]/g, "");
  if (!clean) return 0;
  if (!/^\d+$/.test(clean)) return null;
  return Number(clean);
}

/** A date as shops write it: 2026-12-31, 31/12/2026, 31.12.2026 or 31-12-2026 (day first).
 *  Returns YYYY-MM-DD, "" for an empty cell, or null when it is not a real date. */
export function readDate(raw: string): string | null {
  const clean = raw.trim();
  if (!clean) return "";
  let y: number, m: number, d: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(clean);
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(clean);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

export function parseProductCsv(text: string): ParsedCsv {
  // Excel writes a byte-order mark, which otherwise becomes part of the first header.
  const body = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const lines = body.split("\n");

  const headerLine = lines.findIndex((line) => line.trim() !== "");
  if (headerLine === -1) {
    return { products: [], rejected: [], unknownColumns: [] };
  }

  const headers = splitCsvLine(lines[headerLine]);
  const fields = headers.map(fieldFor);
  const unknownColumns = headers.filter((header, i) => header !== "" && fields[i] === null);

  const products: ParsedProduct[] = [];
  const rejected: RejectedRow[] = [];
  const seenSku = new Set<string>();

  for (let i = headerLine + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") continue;
    // 1-based and counting the header, so it matches what the spreadsheet shows.
    const rowNumber = i + 1;

    const cells = splitCsvLine(line);
    const get = (field: string) => {
      const index = fields.indexOf(field);
      return index === -1 ? "" : (cells[index] ?? "");
    };

    const name = get("name");
    if (!name) {
      rejected.push({ row: rowNumber, raw: line, reason: "No product name" });
      continue;
    }

    const costPrice = readAmount(get("costPrice"));
    if (costPrice === null) {
      rejected.push({ row: rowNumber, raw: line, reason: `Cost "${get("costPrice")}" is not a number` });
      continue;
    }
    const sellingPrice = readAmount(get("sellingPrice"));
    if (sellingPrice === null) {
      rejected.push({ row: rowNumber, raw: line, reason: `Price "${get("sellingPrice")}" is not a number` });
      continue;
    }
    // An empty stock cell means "not given", not zero: re-importing a price list must not
    // wipe out the stock of everything on it.
    const rawQuantity = get("quantity");
    const quantity = rawQuantity.replace(/[,\s]/g, "") === "" ? null : readCount(rawQuantity);
    if (rawQuantity.replace(/[,\s]/g, "") !== "" && quantity === null) {
      rejected.push({ row: rowNumber, raw: line, reason: `Stock "${rawQuantity}" is not a whole number` });
      continue;
    }
    const minStock = readCount(get("minStock"));
    if (minStock === null) {
      rejected.push({ row: rowNumber, raw: line, reason: `Min stock "${get("minStock")}" is not a whole number` });
      continue;
    }

    const expiresAt = readDate(get("expiresAt"));
    if (expiresAt === null) {
      rejected.push({ row: rowNumber, raw: line, reason: `Expiry "${get("expiresAt")}" is not a date (use 2026-12-31 or 31/12/2026)` });
      continue;
    }

    const sku = get("sku");
    const model = get("model");
    const variant = get("variant");
    if (variant && (!model || !sku)) {
      rejected.push({ row: rowNumber, raw: line, reason: "A variant needs a model and its own SKU" });
      continue;
    }
    if (model.length > 120 || variant.length > 80) {
      rejected.push({ row: rowNumber, raw: line, reason: "Model or variant name is too long" });
      continue;
    }
    // A file that repeats a code would otherwise import the first and fail the rest at the
    // database, halfway through, with nothing said about which.
    if (sku && seenSku.has(sku.toLowerCase())) {
      rejected.push({ row: rowNumber, raw: line, reason: `SKU ${sku} appears more than once in this file` });
      continue;
    }
    if (sku) seenSku.add(sku.toLowerCase());

    products.push({
      row: rowNumber,
      name,
      model,
      variant,
      sku,
      barcode: get("barcode"),
      ...splitCategory(get("category"), get("subCategory")),
      unit: get("unit").trim(),
      costPrice,
      sellingPrice,
      quantity,
      minStock,
      expiresAt: expiresAt || null,
      given: {
        costPrice: get("costPrice").trim() !== "",
        sellingPrice: get("sellingPrice").trim() !== "",
        minStock: get("minStock").trim() !== "",
      },
    });
  }

  return { products, rejected, unknownColumns };
}

/** How a sub-category is written beside its category on screen: "Accessory › Earphone". */
export const CATEGORY_SEP = " › ";

/** The category and sub-category of a row. The sub-category has its own column, but a file
 *  that writes both in one cell ("Accessory > Earphone" or "Accessory › Earphone") works
 *  too; a sub-category with no category above it is taken as the category itself. */
export function splitCategory(category: string, subCategory: string): { category: string; subCategory: string } {
  let cat = category.trim();
  let sub = subCategory.trim();
  const parts = cat.split(/\s*[>›]\s*/).filter(Boolean);
  if (parts.length > 1) {
    cat = parts[0];
    if (!sub) sub = parts.slice(1).join(" ");
  }
  if (!cat && sub) return { category: sub, subCategory: "" };
  return { category: cat, subCategory: sub };
}

const CSV_HEADER = "name,sku,barcode,category,sub category,unit,cost,price,stock,min stock";

/** The template a shop downloads to fill in, with example rows from a mini mart, which
 *  also keeps best-before dates (left empty for things that do not go off). */
export const CSV_TEMPLATE = [
  `${CSV_HEADER},expiry`,
  "Coca Cola 330ml,,8851959132012,Drinks,Soft Drinks,PCS,600,800,24,6,2027-03-31",
  "Coca Cola 330ml (Box of 24),COKE-BOX24,,Drinks,Soft Drinks,BOX,13500,18000,5,1,2027-03-31",
  "Rice 5kg,RICE5,,Grocery,,PCS,12000,14000,10,2,",
].join("\n");

/** The same template with a phone shop's stock as the examples: handsets and the
 *  accessories sold beside them, so the categories already make sense to that shop. */
export const PHONE_SHOP_CSV_TEMPLATE = [
  `${CSV_HEADER},model,variant`,
  "Redmi Note 15 Pro 256GB Black,RN15P-256-BLK,,Phone,New,PCS,700000,760000,3,1,Redmi Note 15 Pro,256GB Black",
  "Redmi Note 15 Pro 512GB Blue,RN15P-512-BLU,,Phone,New,PCS,800000,880000,2,1,Redmi Note 15 Pro,512GB Blue",
  "iPhone 11 (64GB),IP11-64-USED,,Phone,Second,PCS,450000,520000,2,1",
  "Type-C Fast Charger 33W,CHG-33W,,Accessory,Adapter,PCS,6000,9000,15,5",
  "Type-C Cable 1m,CBL-TC-1M,,Accessory,Cable,PCS,1500,3000,30,10",
  "Wireless Earphone TWS,EAR-TWS,,Accessory,Earphone,PCS,8000,15000,10,3",
  "Tempered Glass - Vivo Y28,TG-VIVO-Y28,,Accessory,Glass,PCS,800,2000,20,5",
  "Tempered Glass - Vivo Y28 (Box of 10),TG-VIVO-Y28-BOX,,Accessory,Glass,BOX,7000,15000,2,1",
  "Phone Case - Redmi Note 13,CASE-RN13,,Accessory,Case,PCS,2000,5000,10,3",
  "LCD Vivo Y28,LCD-VIVO-Y28,,Spare Parts,LCD,PCS,25000,45000,5,1",
].join("\n");

/** The template for a business category: the phone shop one for a mobile shop, the mini
 *  mart one for everyone else. */
export function csvTemplateFor(category: string | undefined): { csv: string; fileName: string } {
  return category === "MOBILE_SHOP"
    ? { csv: PHONE_SHOP_CSV_TEMPLATE, fileName: "phone-shop-products.csv" }
    : { csv: CSV_TEMPLATE, fileName: "products-template.csv" };
}
