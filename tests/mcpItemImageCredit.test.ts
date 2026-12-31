import { describe, it, expect, vi } from "vitest";

// writeTools/readTools query through @/lib/prisma; these tests inspect the
// advertised schemas and the pure image validation, so stub the client out.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { writeTools, chooseBareCategory } from "../src/lib/mcp/writeTools";
import { readTools } from "../src/lib/mcp/readTools";
import { fineScopeForTool } from "../src/lib/mcp/server";
import {
  decodeItemImageBase64, fetchItemImageUrl, isPublicIpAddress,
  parseItemImageUrl, MCP_MAX_IMAGE_BYTES,
} from "../src/lib/mcp/itemImage";

const tool = (name: string) => {
  const found = [...writeTools, ...readTools].find((t) => t.name === name);
  if (!found) throw new Error(`tool ${name} missing`);
  return found;
};
const props = (name: string) =>
  (tool(name).inputSchema as { properties: Record<string, Record<string, unknown>> }).properties;
const parses = (name: string, args: Record<string, unknown>) =>
  tool(name).schema.safeParse(args).success;

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fake-png-body"),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("fake-jpeg")]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF"), Buffer.from([16, 0, 0, 0]), Buffer.from("WEBPVP8 "),
]);

describe("upload_item_image / online visibility tools", () => {
  it("advertises dataUrl, imageBase64, imageUrl, onlineVisible, clientRef", () => {
    for (const key of ["itemId", "dataUrl", "imageBase64", "mimeType", "imageUrl", "onlineVisible", "clientRef"]) {
      expect(props("upload_item_image")).toHaveProperty(key);
    }
    expect(tool("upload_item_image").scope).toBe("write");
    expect(fineScopeForTool(tool("upload_item_image"))).toBe("inventory:write");
    expect(fineScopeForTool(tool("set_item_online_visibility"))).toBe("inventory:write");
  });

  it("exactly one image source; mimeType only with imageBase64", () => {
    const b64 = PNG.toString("base64");
    expect(parses("upload_item_image", { itemId: "i1", imageBase64: b64 })).toBe(true);
    expect(parses("upload_item_image", { itemId: "i1", imageBase64: b64, mimeType: "image/png", onlineVisible: true, clientRef: "k1" })).toBe(true);
    expect(parses("upload_item_image", { itemId: "i1", dataUrl: `data:image/png;base64,${b64}` })).toBe(true);
    expect(parses("upload_item_image", { itemId: "i1", imageUrl: "https://example.com/a.jpg" })).toBe(true);
    expect(parses("upload_item_image", { itemId: "i1" })).toBe(false);
    expect(parses("upload_item_image", { itemId: "i1", imageBase64: b64, imageUrl: "https://example.com/a.jpg" })).toBe(false);
    expect(parses("upload_item_image", { itemId: "i1", dataUrl: `data:image/png;base64,${b64}`, mimeType: "image/png" })).toBe(false);
    expect(parses("upload_item_image", { itemId: "i1", imageBase64: b64, mimeType: "image/gif" })).toBe(false);
  });

  it("set_item_online_visibility takes itemId or itemIds, not both", () => {
    expect(parses("set_item_online_visibility", { itemId: "i1", onlineVisible: true })).toBe(true);
    expect(parses("set_item_online_visibility", { itemIds: ["i1", "i2"], onlineVisible: false, clientRef: "k" })).toBe(true);
    expect(parses("set_item_online_visibility", { itemId: "i1", itemIds: ["i2"], onlineVisible: true })).toBe(false);
    expect(parses("set_item_online_visibility", { onlineVisible: true })).toBe(false);
    expect(parses("set_item_online_visibility", { itemIds: [], onlineVisible: true })).toBe(false);
    expect(parses("set_item_online_visibility", {
      itemIds: Array.from({ length: 501 }, (_, i) => `i${i}`), onlineVisible: true,
    })).toBe(false);
  });

  it("update_item/create_item accept onlineVisible; list_items filters by it", () => {
    expect(props("update_item")).toHaveProperty("onlineVisible");
    expect(parses("update_item", { id: "i1", onlineVisible: true })).toBe(true);
    expect(parses("create_item", { name: "Cover", onlineVisible: true })).toBe(true);
    expect(props("list_items")).toHaveProperty("online_visible");
    expect(parses("list_items", { online_visible: true })).toBe(true);
    expect(parses("list_items", { online_visible: false })).toBe(true);
  });
});

describe("item image decoding", () => {
  it("decodes raw base64 and data URLs, sniffing the real format", () => {
    expect(decodeItemImageBase64(PNG.toString("base64")).mime).toBe("image/png");
    expect(decodeItemImageBase64(JPEG.toString("base64"), "image/jpeg").mime).toBe("image/jpeg");
    expect(decodeItemImageBase64(`data:image/webp;base64,${WEBP.toString("base64")}`).mime).toBe("image/webp");
    // Line-wrapped base64 from encoders is tolerated.
    const wrapped = PNG.toString("base64").replace(/(.{8})/g, "$1\n");
    expect(decodeItemImageBase64(wrapped).data.equals(PNG)).toBe(true);
  });

  it("rejects declared/actual mismatch, non-images and bad base64", () => {
    expect(() => decodeItemImageBase64(PNG.toString("base64"), "image/jpeg")).toThrow(/does not match/);
    expect(() => decodeItemImageBase64(`data:image/jpeg;base64,${PNG.toString("base64")}`)).toThrow(/does not match/);
    expect(() => decodeItemImageBase64(Buffer.from("not an image").toString("base64"))).toThrow(/JPEG, PNG or WebP/);
    expect(() => decodeItemImageBase64("!!!not-base64!!!")).toThrow(/not valid base64/);
    expect(() => decodeItemImageBase64("data:image/gif;base64,R0lGODlh")).toThrow(/dataUrl must be/);
  });

  it("rejects images over 400 KB", () => {
    const big = Buffer.concat([PNG, Buffer.alloc(MCP_MAX_IMAGE_BYTES)]);
    expect(() => decodeItemImageBase64(big.toString("base64"))).toThrow(/400 KB/);
  });
});

describe("imageUrl SSRF guard", () => {
  it("classifies public vs non-public addresses", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "203.0.114.1", "2606:4700:4700::1111"]) {
      expect(isPublicIpAddress(ip), ip).toBe(true);
    }
    for (const ip of [
      "127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.1", "192.168.1.1",
      "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
      "192.0.2.1", "198.51.100.1", "203.0.113.1", "198.18.0.1",
      "::1", "::", "fe80::1", "fc00::1", "fd00::1", "ff02::1", "2001:db8::1",
      "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a9fe:a9fe", "not-an-ip",
    ]) {
      expect(isPublicIpAddress(ip), ip).toBe(false);
    }
    expect(isPublicIpAddress("::ffff:8.8.8.8")).toBe(true);
  });

  it("rejects local/private/credentialed/non-default-port URLs before fetching", async () => {
    for (const url of [
      "http://localhost/a.jpg",
      "http://shop.local/a.jpg",
      "http://127.0.0.1/a.jpg",
      "http://[::1]/a.jpg",
      "http://169.254.169.254/latest/meta-data",
      "https://user:pass@example.com/a.jpg",
      "https://example.com:8443/a.jpg",
      "ftp://example.com/a.jpg",
      "file:///etc/passwd",
      "not a url",
    ]) {
      expect(() => parseItemImageUrl(url), url).toThrow();
      await expect(fetchItemImageUrl(url)).rejects.toThrow();
    }
    expect(parseItemImageUrl("https://cdn.example.com/a.jpg").hostname).toBe("cdn.example.com");
    expect(parseItemImageUrl("http://8.8.8.8/a.jpg").hostname).toBe("8.8.8.8");
  });
});

describe("create_credit / create_payable tools", () => {
  it("advertises contact-or-person, amount, wallet, dates, clientRef", () => {
    for (const key of ["customerId", "person", "amount", "branchId", "walletId", "date", "creditDate", "dueDate", "currency", "reference", "notes", "clientRef"]) {
      expect(props("create_credit")).toHaveProperty(key);
    }
    for (const key of ["supplierId", "person", "amount", "branchId", "walletId", "date", "payableDate", "dueDate", "currency", "category", "reference", "notes", "clientRef"]) {
      expect(props("create_payable")).toHaveProperty(key);
    }
    expect(fineScopeForTool(tool("create_credit"))).toBe("customers:write");
    expect(fineScopeForTool(tool("create_payable"))).toBe("finance:write");
  });

  it("a cash loan (KLO-style) and a record-only debt both parse", () => {
    expect(parses("create_payable", {
      person: { name: "KLO Cash" }, amount: 100000, walletId: "w1", clientRef: "klo-1",
    })).toBe(true);
    expect(parses("create_payable", { supplierId: "s1", amount: 100000 })).toBe(true);
    expect(parses("create_credit", {
      person: { name: "Aung", phone: "09..." }, amount: 50000, walletId: "w1",
      date: "2026-12-29", dueDate: "2027-01-29",
    })).toBe(true);
    expect(parses("create_credit", { customerId: "c1", amount: 50000, creditDate: "2026-12-29" })).toBe(true);
  });

  it("rejects missing/double contact, non-positive amount, due before date", () => {
    expect(parses("create_credit", { amount: 100 })).toBe(false);
    expect(parses("create_credit", { customerId: "c1", person: { name: "A" }, amount: 100 })).toBe(false);
    expect(parses("create_payable", { supplierId: "s1", person: { name: "A" }, amount: 100 })).toBe(false);
    expect(parses("create_credit", { customerId: "c1", amount: 0 })).toBe(false);
    expect(parses("create_payable", { supplierId: "s1", amount: -5 })).toBe(false);
    expect(parses("create_credit", {
      customerId: "c1", amount: 100, date: "2026-12-29", dueDate: "2026-12-01",
    })).toBe(false);
    expect(parses("create_payable", { person: { name: " " }, amount: 100 })).toBe(false);
    expect(parses("create_credit", { customerId: "c1", amount: 100, currency: "EUR" })).toBe(false);
  });
});

describe("delete_item_image tool (review item 5)", () => {
  it("is a destructive write tool with inventory:write fine scope", () => {
    for (const key of ["imageId", "itemId", "confirm", "preview", "confirmToken", "clientRef"]) {
      expect(props("delete_item_image")).toHaveProperty(key);
    }
    expect(tool("delete_item_image").scope).toBe("write");
    expect(tool("delete_item_image").destructive).toBe(true);
    expect(fineScopeForTool(tool("delete_item_image"))).toBe("inventory:write");
  });

  it("requires imageId; itemId guard and confirm fields parse", () => {
    expect(parses("delete_item_image", { imageId: "img1", confirm: true })).toBe(true);
    expect(parses("delete_item_image", { imageId: "img1", itemId: "i1", preview: true })).toBe(true);
    expect(parses("delete_item_image", { confirm: true })).toBe(false);
    expect(parses("delete_item_image", { imageId: "img1", bogus: 1 })).toBe(false);
  });
});

describe("link_purchase_expense tool (purchase expense backfill)", () => {
  it("is a write tool with finance:write fine scope, not destructive", () => {
    for (const key of ["purchaseId", "txnNo", "purpose", "clientRef"]) {
      expect(props("link_purchase_expense")).toHaveProperty(key);
    }
    expect(tool("link_purchase_expense").scope).toBe("write");
    expect(tool("link_purchase_expense").destructive).toBeFalsy();
    expect(fineScopeForTool(tool("link_purchase_expense"))).toBe("finance:write");
    expect(tool("link_purchase_expense").description).toContain("without moving wallet money");
  });

  it("takes purchaseId or txnNo, requires one, rejects unknown fields", () => {
    expect(parses("link_purchase_expense", { txnNo: "PUR-000027" })).toBe(true);
    expect(parses("link_purchase_expense", { purchaseId: "p1", clientRef: "k1" })).toBe(true);
    expect(parses("link_purchase_expense", { txnNo: "PUR-000027", purpose: "SERVICE" })).toBe(true);
    expect(parses("link_purchase_expense", {})).toBe(false);
    expect(parses("link_purchase_expense", { txnNo: "PUR-000027", amount: 100 })).toBe(false);
    expect(parses("link_purchase_expense", { txnNo: "PUR-000027", walletId: "w1" })).toBe(false);
  });
});

describe("bare category name resolution (review item 4)", () => {
  it("prefers the sub-category in use over an empty top-level namesake (LCD)", () => {
    expect(chooseBareCategory([
      { id: "top-lcd", parentId: null, itemCount: 0 },
      { id: "spare-lcd", parentId: "spare", itemCount: 107 },
    ])).toEqual({ kind: "one", id: "spare-lcd" });
  });

  it("single match wins; no match creates; all-empty keeps top-level", () => {
    expect(chooseBareCategory([{ id: "a", parentId: "p", itemCount: 0 }]))
      .toEqual({ kind: "one", id: "a" });
    expect(chooseBareCategory([])).toEqual({ kind: "none" });
    expect(chooseBareCategory([
      { id: "top", parentId: null, itemCount: 0 },
      { id: "sub", parentId: "p", itemCount: 0 },
    ])).toEqual({ kind: "one", id: "top" });
  });

  it("a tie between in-use namesakes is ambiguous (full path required)", () => {
    expect(chooseBareCategory([
      { id: "top", parentId: null, itemCount: 5 },
      { id: "sub", parentId: "p", itemCount: 5 },
    ])).toEqual({ kind: "ambiguous" });
    expect(chooseBareCategory([
      { id: "sub1", parentId: "p1", itemCount: 0 },
      { id: "sub2", parentId: "p2", itemCount: 0 },
    ])).toEqual({ kind: "ambiguous" });
  });
});

describe("list_suppliers / purchase payment status (review items 3, 6)", () => {
  it("list_suppliers advertises creditors too", () => {
    expect(tool("list_suppliers").description).toContain("CREDITOR");
  });

  it("list_purchases payment_status still parses; status is computed", () => {
    expect(parses("list_purchases", { payment_status: "PAID" })).toBe(true);
    expect(tool("list_purchases").description).toContain("payable");
  });
});
