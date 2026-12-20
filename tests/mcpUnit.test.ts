import { describe, it, expect, vi } from "vitest";

// writeTools queries through @/lib/prisma; these tests only inspect the
// advertised schemas, so stub the client out.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { writeTools } from "../src/lib/mcp/writeTools";
import { parseProductCsv } from "../src/lib/productCsv";

const tool = (name: string) => {
  const found = writeTools.find((t) => t.name === name);
  if (!found) throw new Error(`tool ${name} missing`);
  return found;
};
const props = (name: string) =>
  (tool(name).inputSchema as { properties: Record<string, unknown> }).properties;

describe("MCP item unit support", () => {
  it("create_item accepts unit and unitId", () => {
    expect(props("create_item")).toHaveProperty("unit");
    expect(props("create_item")).toHaveProperty("unitId");
    expect(tool("create_item").schema.safeParse({ name: "Cable", unit: "box" }).success).toBe(true);
    expect(tool("create_item").schema.safeParse({ name: "Cable", unit: "ခု" }).success).toBe(true);
    expect(tool("create_item").schema.safeParse({ name: "Cable", unit: "" }).success).toBe(false);
  });

  it("update_item accepts unit, unitId and null to clear", () => {
    expect(props("update_item")).toHaveProperty("unit");
    expect(props("update_item")).toHaveProperty("unitId");
    expect(tool("update_item").schema.safeParse({ id: "i1", unit: "kg" }).success).toBe(true);
    expect(tool("update_item").schema.safeParse({ id: "i1", unit: null }).success).toBe(true);
    expect(tool("update_item").schema.safeParse({ id: "i1", unitId: null }).success).toBe(true);
  });

  it("import parser reads unit under unit/uom/ယူနစ် headers for the MCP import to save", () => {
    for (const header of ["unit", "UOM", "ယူနစ်"]) {
      const { products, unknownColumns } = parseProductCsv(`name,${header},price\nCable,box,3000`);
      expect(products[0].unit).toBe("box");
      expect(unknownColumns).toEqual([]);
    }
    // Export header shape round-trips: unit column is recognised, not unknown.
    const exported = "id,name,category,unit,sku,barcode,cost,price,stock,active\n" +
      "i1,Cable,Accessories,box,CB-1,,1000,3000,5,yes";
    const { products, unknownColumns } = parseProductCsv(exported);
    expect(products[0].unit).toBe("box");
    expect(unknownColumns).not.toContain("unit");
  });

  it("import/export descriptions promise the unit round-trip", () => {
    expect(tool("import_items_csv").description).toContain("unit");
    expect(tool("export_items_csv").description).toContain("unit");
  });
});
