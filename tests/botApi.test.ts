import { describe, it, expect } from "vitest";
import { z } from "zod";
import { botToolArgs, handleBotRequest } from "../src/lib/mcp/bot";
import { extractMcpToken, McpToolError, type McpContext, type McpToolDef } from "../src/lib/mcp/types";

const ctx = (scopes: McpContext["scopes"]): McpContext => ({
  businessId: "biz-1",
  tokenId: "tok-1",
  tokenName: "test bot",
  scopes,
  branchIds: [],
});

const tools: McpToolDef[] = [
  {
    name: "dashboard_summary",
    title: "Dashboard summary",
    description: "Summary",
    scope: "read",
    inputSchema: { type: "object", properties: {} },
    schema: z.strictObject({ branchId: z.string().optional() }),
    run: async () => ({ salesToday: 53000, totalMinor: 5300000n }),
  },
  {
    name: "list_items",
    title: "List items",
    description: "Items",
    scope: "read",
    inputSchema: { type: "object", properties: {} },
    schema: z.strictObject({
      search: z.string().optional(),
      low_stock_only: z.boolean().default(false),
      limit: z.number().int().min(1).max(200).default(50),
    }),
    run: async (_ctx, args: { search?: string; low_stock_only: boolean; limit: number }) => ({
      total: 1,
      echo: args,
    }),
  },
  {
    name: "sales_history",
    title: "Sales history",
    description: "Sales",
    scope: "read",
    inputSchema: { type: "object", properties: {} },
    schema: z.strictObject({
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.number().int().min(1).max(200).default(50),
    }),
    run: async (_ctx, args: { from?: string; to?: string }) => ({ from: args.from, to: args.to }),
  },
  {
    name: "create_sale",
    title: "Create sale",
    description: "Sale",
    scope: "sale",
    inputSchema: { type: "object", properties: {} },
    schema: z.strictObject({
      items: z.array(z.object({ itemId: z.string(), qty: z.number().int().min(1) })).min(1),
      clientRef: z.string().min(1),
    }),
    run: async (_ctx, args: { clientRef: string }) => {
      if (args.clientRef === "bad-item") throw new McpToolError("Item x not found in this business");
      return { txnNo: "SAL-000001", clientRef: args.clientRef };
    },
  },
];

const q = (s: string) => new URLSearchParams(s);

describe("bot api", () => {
  it("runs a read endpoint and returns JSON-safe body", async () => {
    const res = await handleBotRequest(ctx(["read"]), "summary", { query: q("") }, tools);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ salesToday: 53000, totalMinor: "5300000" });
  });

  it("maps query params (q alias, boolean, limit clamp)", async () => {
    const args = botToolArgs("items", q("q=cola&low_stock_only=1&limit=999"), undefined);
    expect(args).toEqual({ search: "cola", low_stock_only: true, limit: 200 });
    const res = await handleBotRequest(ctx(["read"]), "items", { query: q("q=cola&limit=5") }, tools);
    expect(res.status).toBe(200);
    expect((res.body as { echo: unknown }).echo).toEqual({ search: "cola", low_stock_only: false, limit: 5 });
  });

  it("sales/today pins from=to=today", async () => {
    const res = await handleBotRequest(
      ctx(["read"]),
      "sales/today",
      { query: q(""), today: "2026-12-20" },
      tools
    );
    expect(res.body).toEqual({ from: "2026-12-20", to: "2026-12-20" });
  });

  it("enforces scope: read token cannot create a sale", async () => {
    const res = await handleBotRequest(
      ctx(["read"]),
      "sale",
      { body: { items: [{ itemId: "i1", qty: 1 }], clientRef: "r1" } },
      tools
    );
    expect(res.status).toBe(403);
    expect((res.body as { error: { code: string } }).error.code).toBe("forbidden_scope");
  });

  it("creates a sale with sale scope (201) and maps tool errors to 400", async () => {
    const ok = await handleBotRequest(
      ctx(["sale"]),
      "sale",
      { body: { items: [{ itemId: "i1", qty: 2 }], clientRef: "r2" } },
      tools
    );
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ txnNo: "SAL-000001", clientRef: "r2" });

    const bad = await handleBotRequest(
      ctx(["admin"]),
      "sale",
      { body: { items: [{ itemId: "x", qty: 1 }], clientRef: "bad-item" } },
      tools
    );
    expect(bad.status).toBe(400);
    expect((bad.body as { error: { message: string } }).error.message).toContain("not found");
  });

  it("rejects invalid arguments and unknown endpoints", async () => {
    const invalid = await handleBotRequest(ctx(["sale"]), "sale", { body: { items: [] } }, tools);
    expect(invalid.status).toBe(400);
    expect((invalid.body as { error: { code: string } }).error.code).toBe("invalid_arguments");

    const missing = await handleBotRequest(ctx(["admin"]), "nope", {}, tools);
    expect(missing.status).toBe(404);
  });
});

describe("token extraction (Grok/bot header shapes)", () => {
  const headers = (map: Record<string, string>) => ({
    get: (name: string) => map[name.toLowerCase()] ?? null,
  });

  it("accepts Bearer, bare token, and x-api-key", () => {
    expect(extractMcpToken(headers({ authorization: "Bearer mcp_abc" }))).toBe("mcp_abc");
    expect(extractMcpToken(headers({ authorization: "bearer mcp_abc" }))).toBe("mcp_abc");
    expect(extractMcpToken(headers({ authorization: "mcp_abc" }))).toBe("mcp_abc");
    expect(extractMcpToken(headers({ "x-api-key": "mcp_abc" }))).toBe("mcp_abc");
    expect(extractMcpToken(headers({}))).toBeNull();
    expect(extractMcpToken(headers({ authorization: "Basic xyz" }))).toBeNull();
  });
});
