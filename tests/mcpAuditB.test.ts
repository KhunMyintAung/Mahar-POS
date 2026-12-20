import { createHash } from "crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// writeTools queries through @/lib/prisma. These tests are schema-level plus
// the confirmation/idempotency gates, which must decide before any DB write,
// so the client is stubbed: a wallet lookup throwing DB_REACHED proves a
// call got past the gate, and clientOp/auditLog rows drive replay tests.
const db = vi.hoisted(() => ({
  clientOpRow: null as null | Record<string, unknown>,
  auditRow: null as null | Record<string, unknown>,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findFirst: async () => ({ id: "u1" }) },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({
      clientOp: { findUnique: async () => db.clientOpRow },
      auditLog: { findFirst: async () => db.auditRow },
      wallet: { findFirst: async () => { throw new Error("DB_REACHED"); } },
    }),
  },
}));

import { writeTools } from "../src/lib/mcp/writeTools";
import type { McpContext } from "../src/lib/mcp/types";

const tool = (name: string) => {
  const found = writeTools.find((t) => t.name === name);
  if (!found) throw new Error(`tool ${name} missing`);
  return found;
};
const props = (name: string) =>
  (tool(name).inputSchema as { properties: Record<string, Record<string, unknown>> }).properties;
const required = (name: string) =>
  (tool(name).inputSchema as { required?: string[] }).required ?? [];
const parses = (name: string, args: Record<string, unknown>) =>
  tool(name).schema.safeParse(args).success;
const run = (name: string, ctx: McpContext, args: Record<string, unknown>) =>
  tool(name).run(ctx, args as never) as Promise<Record<string, unknown>>;

const adminCtx: McpContext = {
  businessId: "b1", tokenId: "t1", tokenName: "test",
  scopes: ["admin"], branchIds: [], createdById: "u1",
};
const writeCtx: McpContext = { ...adminCtx, scopes: ["write", "sale"] };

beforeEach(() => {
  db.clientOpRow = null;
  db.auditRow = null;
  vi.stubEnv("AUTH_SECRET", "test-secret-for-confirm-tokens");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("clientRef idempotency is advertised on every write tool", () => {
  const newlyCovered = [
    "create_item", "update_item", "adjust_stock",
    "create_customer", "update_customer", "create_supplier", "update_supplier",
    "create_repair", "update_repair_status", "partner_job_update",
    "wallet_adjust", "cancel_sale", "import_items_csv", "import_customers_csv",
  ];
  const alreadyCovered = [
    "record_expense", "record_income", "pay_repair", "wallet_transfer",
    "biller_topup", "purchase_create", "pay_supplier", "collect_credit",
    "create_sale",
  ];
  it.each([...newlyCovered, ...alreadyCovered])("%s accepts clientRef", (name) => {
    expect(props(name)).toHaveProperty("clientRef");
    expect(String(props(name).clientRef.description)).toContain("IDEMPOTENCY_CONFLICT");
  });

  it("schemas accept a clientRef (spot checks across shapes)", () => {
    expect(parses("create_item", { name: "Cable", clientRef: "k1" })).toBe(true);
    expect(parses("update_customer", { id: "c1", name: "A", clientRef: "k1" })).toBe(true);
    expect(parses("partner_job_update", { partner: "AC", voucher: "V1", status: "DONE", clientRef: "k1" })).toBe(true);
    expect(parses("import_items_csv", { csv: "name\nCable", clientRef: "k1" })).toBe(true);
    expect(parses("cancel_sale", { saleId: "s1", reason: "wrong item", clientRef: "k1" })).toBe(true);
  });

  it("same clientRef + same payload replays; different payload conflicts", async () => {
    // Canonical payload of { name: "A" } (clientRef stripped), hashed as the
    // first call stored it in its audit row.
    const payloadHash = createHash("sha256").update('{"name":"A"}').digest("hex");
    db.clientOpRow = { businessId: "b1", kind: "mcp.create_customer", refId: "c1" };
    db.auditRow = {
      after: JSON.stringify({ clientRef: "k1", payloadHash, result: { id: "c1", name: "A" } }),
    };
    const replay = await run("create_customer", writeCtx, { name: "A", clientRef: "k1" });
    expect(replay).toMatchObject({ id: "c1", name: "A", idempotent: true, clientRef: "k1" });
    await expect(run("create_customer", writeCtx, { name: "B", clientRef: "k1" }))
      .rejects.toThrow(/IDEMPOTENCY_CONFLICT/);
  });
});

describe("destructive tools: reason, confirm, preview/confirmToken", () => {
  const destructive = ["adjust_stock", "wallet_transfer", "wallet_adjust", "cancel_sale"];
  const reasonRequired: Record<string, Record<string, unknown>> = {
    adjust_stock: { itemId: "i1", quantity: -1 },
    wallet_adjust: { walletId: "w1", amount: -500 },
    cancel_sale: { saleId: "s1" },
  };

  it.each(destructive)("%s advertises confirm/preview/confirmToken", (name) => {
    expect(tool(name).destructive).toBe(true);
    for (const key of ["confirm", "preview", "confirmToken"]) {
      expect(props(name)).toHaveProperty(key);
    }
    expect(String(props(name).confirm.description)).toContain("admin included");
    expect(tool(name).description).not.toContain("unless the token has admin scope");
  });

  it.each(Object.keys(reasonRequired))("%s requires a non-empty reason in schema", (name) => {
    expect(required(name)).toContain("reason");
    expect(parses(name, reasonRequired[name])).toBe(false);
    expect(parses(name, { ...reasonRequired[name], reason: "   " })).toBe(false);
    expect(parses(name, { ...reasonRequired[name], reason: "counted the shelf" })).toBe(true);
  });

  it("wallet_transfer does not require a reason", () => {
    expect(required("wallet_transfer")).not.toContain("reason");
    expect(parses("wallet_transfer", { fromWalletId: "w1", toWalletId: "w2", amount: 100 })).toBe(true);
  });

  it("admin no longer bypasses confirm", async () => {
    await expect(run("wallet_adjust", adminCtx, { walletId: "w1", amount: -500, reason: "recount" }))
      .rejects.toThrow(/admin included/);
    await expect(run("wallet_transfer", adminCtx, { fromWalletId: "w1", toWalletId: "w2", amount: 100 }))
      .rejects.toThrow(/needs confirmation/);
  });

  it("reason is runtime-checked even when the schema is bypassed", async () => {
    await expect(run("adjust_stock", adminCtx, { itemId: "i1", quantity: -1, confirm: true }))
      .rejects.toThrow(/requires a non-empty reason/);
    await expect(run("cancel_sale", adminCtx, { saleId: "s1", reason: "  ", confirm: true }))
      .rejects.toThrow(/requires a non-empty reason/);
  });

  it("preview:true writes nothing and returns a bound confirmToken", async () => {
    const args = { walletId: "w1", amount: -500, reason: "recount" };
    const out = await run("wallet_adjust", adminCtx, { ...args, preview: true });
    expect(out.preview).toMatchObject({ tool: "wallet_adjust", destructive: true });
    expect(typeof out.confirmToken).toBe("string");
    const expiresAt = Date.parse(String(out.expiresAt));
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 1_000);

    // The token executes the exact previewed arguments (gate passes, DB hit).
    await expect(run("wallet_adjust", adminCtx, { ...args, confirmToken: out.confirmToken }))
      .rejects.toThrow("DB_REACHED");
    // ...but not different arguments, another tool, or another business.
    await expect(run("wallet_adjust", adminCtx, { ...args, amount: -900, confirmToken: out.confirmToken }))
      .rejects.toThrow(/Invalid confirmToken/);
    await expect(run("wallet_adjust", { ...adminCtx, businessId: "b2" }, { ...args, confirmToken: out.confirmToken }))
      .rejects.toThrow(/Invalid confirmToken/);
    await expect(run("wallet_adjust", adminCtx, { ...args, preview: true, confirmToken: out.confirmToken }))
      .rejects.toThrow(/not both/);
  });

  it("confirmToken expires after 5 minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
    const args = { walletId: "w1", amount: 100, reason: "recount" };
    const out = await run("wallet_adjust", writeCtx, { ...args, preview: true });
    vi.setSystemTime(new Date("2026-12-20T00:06:00Z"));
    await expect(run("wallet_adjust", writeCtx, { ...args, confirmToken: out.confirmToken }))
      .rejects.toThrow(/expired/);
  });

  it("confirm:true alone still executes (compat)", async () => {
    await expect(run("wallet_adjust", writeCtx,
      { walletId: "w1", amount: -500, reason: "recount", confirm: true }))
      .rejects.toThrow("DB_REACHED");
  });
});

describe("positive amounts use exclusiveMinimum 0", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["record_expense", { category: "Rent" }],
    ["record_income", { category: "Other" }],
    ["pay_repair", { id: "r1" }],
    ["wallet_transfer", { fromWalletId: "w1", toWalletId: "w2" }],
    ["biller_topup", { billerId: "b1" }],
    ["pay_supplier", { supplierId: "s1" }],
    ["collect_credit", { customerId: "c1" }],
  ];
  it.each(cases)("%s amount is > 0 in JSON schema and zod", (name, base) => {
    expect(props(name).amount.exclusiveMinimum).toBe(0);
    expect(parses(name, { ...base, amount: 0 })).toBe(false);
    expect(parses(name, { ...base, amount: -100 })).toBe(false);
    expect(parses(name, { ...base, amount: 100 })).toBe(true);
  });

  it("signed exceptions stay signed: wallet_adjust / adjust_stock", () => {
    expect(props("wallet_adjust").amount.exclusiveMinimum).toBeUndefined();
    expect(parses("wallet_adjust", { walletId: "w1", amount: -500, reason: "recount" })).toBe(true);
    expect(parses("wallet_adjust", { walletId: "w1", amount: 0, reason: "recount" })).toBe(false);
    expect(parses("adjust_stock", { itemId: "i1", quantity: -2, reason: "damaged" })).toBe(true);
    expect(parses("adjust_stock", { itemId: "i1", quantity: 0, reason: "damaged" })).toBe(false);
  });
});

describe("alias pairs with different values are an error", () => {
  const conflicts: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["update_item", { id: "i1", sellingPrice: 100, price: 200 }, { id: "i1", sellingPrice: 100, price: 100 }],
    ["update_item", { id: "i1", costPrice: 100, cost: 200 }, { id: "i1", costPrice: 100, cost: 100 }],
    ["create_repair", { deviceModel: "A15", problem: "screen", issue: "battery" },
      { deviceModel: "A15", problem: "screen", issue: "screen" }],
    ["create_repair", { deviceModel: "A15", problem: "screen", estimatedCost: 100, estimate: 200 },
      { deviceModel: "A15", problem: "screen", estimatedCost: 100, estimate: 100 }],
    ["update_repair_status", { id: "r1", technician_id: "u1", technicianId: "u2" },
      { id: "r1", technician_id: "u1", technicianId: "u1" }],
    ["update_repair_status", { id: "r1", technician_name: "A", technicianName: "B" },
      { id: "r1", technician_name: "A", technicianName: "A" }],
    ["update_repair_status", { id: "r1", promised_date: "2026-12-21", promisedDate: "2026-12-22" },
      { id: "r1", promised_date: "2026-12-21", promisedDate: "2026-12-21" }],
    ["wallet_transfer", { fromWalletId: "w1", from: "w9", toWalletId: "w2", amount: 1 },
      { fromWalletId: "w1", from: "w1", toWalletId: "w2", amount: 1 }],
    ["wallet_transfer", { fromWalletId: "w1", toWalletId: "w2", to: "w9", amount: 1 },
      { fromWalletId: "w1", toWalletId: "w2", to: "w2", amount: 1 }],
    ["pay_supplier", { supplierId: "s1", amount: 1, note: "a", notes: "b" },
      { supplierId: "s1", amount: 1, note: "a", notes: "a" }],
    ["cancel_sale", { saleId: "s1", id: "s2", reason: "wrong" },
      { saleId: "s1", id: "s1", reason: "wrong" }],
    ["export_items_csv", { include_inactive: true, includeInactive: false },
      { include_inactive: true, includeInactive: true }],
  ];
  it.each(conflicts)("%s rejects conflicting aliases, accepts equal ones", (name, bad, good) => {
    expect(parses(name, bad)).toBe(false);
    expect(parses(name, good)).toBe(true);
  });

  it("conflict is also runtime-checked when the schema is bypassed", async () => {
    await expect(run("update_item", writeCtx, { id: "i1", sellingPrice: 100, price: 200 }))
      .rejects.toThrow(/Conflicting arguments: sellingPrice and price/);
  });
});

describe("CSV import limits are in the description and schema", () => {
  it.each(["import_items_csv", "import_customers_csv"])("%s states max rows/bytes", (name) => {
    expect(tool(name).description).toContain("1000 rows");
    expect(tool(name).description).toContain("2,000,000 characters");
    expect(props(name).csv.maxLength).toBe(2_000_000);
    expect(parses(name, { csv: "name\nCable" })).toBe(true);
    expect(parses(name, { csv: "x".repeat(2_000_001) })).toBe(false);
  });
});
