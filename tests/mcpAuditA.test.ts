import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";

// Tool registries / auth query through @/lib/prisma; stub it out.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const authMock = vi.hoisted(() => ({ authenticateMcp: vi.fn() }));
vi.mock("@/lib/mcp/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mcp/auth")>();
  return { ...actual, authenticateMcp: authMock.authenticateMcp };
});
vi.mock("@/lib/shopZone", () => ({
  inShopZone: (_businessId: string, fn: () => unknown) => fn(),
}));
vi.mock("@/lib/client-ip", () => ({ clientIp: () => "127.0.0.1" }));

import { NextRequest } from "next/server";
import { GET, POST, DELETE } from "../src/app/api/mcp/route";
import {
  canRunTool,
  fineScopeForTool,
  handleMcpRequest,
  toolAnnotations,
  whoamiTool,
} from "../src/lib/mcp/server";
import { classifyMcpError, mcpToolError } from "../src/lib/mcp/errors";
import { consumeMcpRateLimit, MCP_RATE_LIMIT, parseScopes } from "../src/lib/mcp/auth";
import {
  effectiveFineScopes,
  hasToolScope,
  McpToolError,
  resolveBranchId,
  type McpContext,
  type McpToolDef,
} from "../src/lib/mcp/types";

const ctx = (scopes: McpContext["scopes"], branchIds: string[] = []): McpContext => ({
  businessId: "biz-1",
  tokenId: "tok-1",
  tokenName: "audit-token",
  scopes,
  branchIds,
});

const tool = (partial: Partial<McpToolDef> & { name: string }): McpToolDef => ({
  title: partial.name,
  description: partial.name,
  scope: "read",
  inputSchema: { type: "object", properties: {} },
  schema: z.object({}).passthrough(),
  run: async () => ({ ok: true, tool: partial.name }),
  ...partial,
});

const tools: McpToolDef[] = [
  tool({ name: "list_wallets" }),
  tool({ name: "list_items" }),
  tool({
    name: "create_sale",
    scope: "sale",
    schema: z.object({ amount: z.number() }),
    run: async () => ({ sold: true }),
  }),
  tool({ name: "import_items_csv", scope: "import" }),
  tool({ name: "export_items_csv", scope: "export" }),
  tool({ name: "adjust_stock", scope: "write", destructive: true }),
  tool({
    name: "get_item",
    schema: z.object({ id: z.string() }),
    run: async () => {
      throw mcpToolError("NOT_FOUND", "Item not found", { field: "id" });
    },
  }),
  tool({
    name: "record_expense",
    scope: "write",
    run: async () => {
      throw new Error("boom mcp_secretvalue123");
    },
  }),
];

// Loose JSON-RPC shape for assertions; fields are checked at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRec = Record<string, any>;
type Rpc = {
  id?: unknown;
  result?: AnyRec;
  error?: { code: number; message: string; data?: { error: AnyRec } };
};
const call = (c: McpContext, body: unknown, requestId = "req-test-1") =>
  handleMcpRequest(c, body, tools, { requestId }) as Promise<Rpc | null>;
const callTool = (c: McpContext, name: string, args: Record<string, unknown> = {}) =>
  call(c, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

describe("structured tool errors", () => {
  it("scope denial carries code, accepted scopes and requestId", async () => {
    const res = await callTool(ctx(["read"]), "create_sale", { amount: 100 });
    const error = res?.result?.structuredContent?.error;
    expect(res?.result?.isError).toBe(true);
    expect(error).toMatchObject({
      code: "SCOPE_REQUIRED",
      retryable: false,
      requestId: "req-test-1",
    });
    expect(error.details).toMatchObject({
      tool: "create_sale",
      requiredScope: "sale",
      fineScope: "pos:write",
      acceptedScopes: ["sale", "pos:write"],
      currentScopes: ["read"],
    });
    expect(res?.result?.content?.[0]?.text).toContain('"sale" scope (or "pos:write")');
  });

  it("validation errors name the field and list every issue", async () => {
    const res = await callTool(ctx(["sale"]), "create_sale", { amount: "lots" });
    const error = res?.result?.structuredContent?.error;
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.field).toBe("amount");
    expect(error.details.issues[0].field).toBe("amount");
    expect(error.requestId).toBe("req-test-1");
  });

  it("destructive tools ask for confirmation with field=confirm", async () => {
    const res = await callTool(ctx(["write"]), "adjust_stock");
    expect(res?.result?.structuredContent?.error).toMatchObject({
      code: "CONFIRMATION_REQUIRED",
      field: "confirm",
      retryable: false,
    });
  });

  it("explicit mcpToolError codes and fields survive; unknowns are INTERNAL_ERROR, redacted", async () => {
    const notFound = await callTool(ctx(["read"]), "get_item", { id: "x" });
    expect(notFound?.result?.structuredContent?.error).toMatchObject({
      code: "NOT_FOUND",
      field: "id",
      message: "Item not found",
    });

    const internal = await callTool(ctx(["write"]), "record_expense");
    const error = internal?.result?.structuredContent?.error;
    expect(error.code).toBe("INTERNAL_ERROR");
    expect(error.message).toContain("record_expense failed:");
    expect(error.message).not.toContain("mcp_secretvalue123");
  });

  it("classifies bare messages: conflict, rate limit (retryable), branch", () => {
    expect(classifyMcpError(new Error("already paid"), "r").code).toBe("INTERNAL_ERROR");
    expect(
      classifyMcpError(mcpToolError("CONFLICT", "already paid"), "r")
    ).toMatchObject({ code: "CONFLICT", retryable: false });
    expect(classifyMcpError(new McpToolError("Rate limit: slow down"), "r")).toMatchObject({
      code: "RATE_LIMITED",
      retryable: true,
    });
    expect(classifyMcpError(new McpToolError("Sale not found"), "r").code).toBe("NOT_FOUND");
    let branchError: unknown;
    try {
      resolveBranchId(ctx(["read"], ["b1"]), "b2");
    } catch (e) {
      branchError = e;
    }
    expect(classifyMcpError(branchError, "r")).toMatchObject({
      code: "BRANCH_NOT_ALLOWED",
      field: "branchId",
    });
  });

  it("unknown tool / method are JSON-RPC errors with structured data", async () => {
    const unknown = await callTool(ctx(["admin"]), "nope");
    expect(unknown?.error?.code).toBe(-32602);
    expect(unknown?.error?.data?.error).toMatchObject({
      code: "UNKNOWN_TOOL",
      field: "name",
      requestId: "req-test-1",
    });
    const method = await call(ctx(["admin"]), { jsonrpc: "2.0", id: 2, method: "bogus/method" });
    expect(method?.error?.data?.error.code).toBe("METHOD_NOT_FOUND");
  });

  it("one requestId covers a whole batch", async () => {
    const res = (await handleMcpRequest(
      ctx(["read"]),
      [
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_sale", arguments: {} } },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "adjust_stock", arguments: {} } },
      ],
      tools,
      { requestId: "req-batch" }
    )) as Rpc[];
    expect(res.map((r) => r.result?.structuredContent?.error?.requestId)).toEqual([
      "req-batch",
      "req-batch",
    ]);
  });
});

describe("granular scopes", () => {
  it("fine scope alone unlocks its domain, coarse scope still works", async () => {
    const finance = ctx(["finance:read"]);
    expect((await callTool(finance, "list_wallets"))?.result?.isError).toBeUndefined();
    expect((await callTool(finance, "list_items"))?.result?.structuredContent?.error?.code).toBe(
      "SCOPE_REQUIRED"
    );
    expect((await callTool(ctx(["read"]), "list_items"))?.result?.isError).toBeUndefined();
  });

  it("pos:write rings sales; plain write does not gain sales", async () => {
    expect(
      (await callTool(ctx(["pos:write"]), "create_sale", { amount: 5 }))?.result?.structuredContent
    ).toEqual({ sold: true });
    expect(
      (await callTool(ctx(["write"]), "create_sale", { amount: 5 }))?.result?.structuredContent
        ?.error?.code
    ).toBe("SCOPE_REQUIRED");
  });

  it("fine write/read include the matching import/export tools", async () => {
    expect((await callTool(ctx(["inventory:write"]), "import_items_csv"))?.result?.isError).toBeUndefined();
    expect((await callTool(ctx(["inventory:read"]), "export_items_csv"))?.result?.isError).toBeUndefined();
    expect((await callTool(ctx(["finance:read"]), "export_items_csv"))?.result?.isError).toBe(true);
  });

  it("tools/list filters by fine scope and advertises scope metadata", async () => {
    const res = await call(ctx(["finance:read"]), { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = res?.result?.tools?.map((t: AnyRec) => t.name);
    expect(names).toEqual(["whoami", "list_wallets"]);
    expect(res?.result?.tools?.[1]._meta).toEqual({ scope: "read", fineScope: "finance:read" });
  });

  it("mapping: explicit table, category patterns, declared override, unknown", () => {
    expect(fineScopeForTool({ name: "collect_credit", scope: "write" })).toBe("customers:write");
    expect(fineScopeForTool({ name: "export_customers_csv", scope: "export" })).toBe("customers:read");
    expect(fineScopeForTool({ name: "record_expense", scope: "write" })).toBe("finance:write");
    expect(fineScopeForTool({ name: "list_repairs", scope: "read" })).toBe("repairs:read");
    expect(fineScopeForTool({ name: "payroll_summary", scope: "read" })).toBe("hr:read");
    expect(fineScopeForTool({ name: "mystery_tool", scope: "read" })).toBeUndefined();
    expect(
      fineScopeForTool({ name: "list_items", scope: "read", fineScope: null })
    ).toBeUndefined();
    expect(
      fineScopeForTool({ name: "list_items", scope: "read", fineScope: "reports:read" })
    ).toBe("reports:read");
    expect(canRunTool(ctx(["admin"]), tools[2])).toBe(true);
    expect(hasToolScope(["finance:read"], { scope: "read", fineScope: "finance:read" })).toBe(true);
  });

  it("parseScopes keeps fine scopes, drops junk; effective expansion is display-only", () => {
    expect(parseScopes(["read", "finance:read", "bogus", 42])).toEqual(["read", "finance:read"]);
    expect(parseScopes("read")).toEqual([]);
    const write = effectiveFineScopes(["write"]);
    expect(write).toContain("finance:write");
    expect(write).not.toContain("pos:write");
    expect(effectiveFineScopes(["sale"])).toEqual(["pos:write"]);
  });
});

describe("annotations and whoami", () => {
  it("read/export/read-shaped tools are readOnly + idempotent", () => {
    expect(toolAnnotations({ name: "export_items_csv", title: "x", scope: "export" })).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
    });
    expect(toolAnnotations({ name: "sales_history", title: "x", scope: "read" }).readOnlyHint).toBe(true);
    expect(
      toolAnnotations({ name: "create_sale", title: "x", scope: "sale" })
    ).toMatchObject({ readOnlyHint: false, idempotentHint: false });
    expect(
      toolAnnotations({ name: "create_sale", title: "x", scope: "sale", idempotent: true })
        .idempotentHint
    ).toBe(true);
  });

  it("whoami is listed first, needs no scope, and reports identity", async () => {
    const noScopes = ctx([], ["b1"]);
    const list = await call(noScopes, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(list?.result?.tools?.map((t: AnyRec) => t.name)).toEqual(["whoami"]);
    expect(list?.result?.tools?.[0].annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
    });
    expect(whoamiTool.name).toBe("whoami");

    const res = await callTool(ctx(["finance:read", "read"]), "whoami");
    expect(res?.result?.structuredContent).toMatchObject({
      businessId: "biz-1",
      tokenName: "audit-token",
      coarseScopes: ["read"],
      fineScopes: ["finance:read"],
      branchScope: "all",
      requestId: "req-test-1",
    });
    expect(res?.result?.structuredContent?.effectiveFineScopes).toContain("inventory:read");
    expect(res?.result?.structuredContent?.prompts).toContain("daily_shop_summary");
  });

  it("initialize documents stateless sessions and structured errors", async () => {
    const res = await call(ctx(["read"]), {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    expect(res?.result?.protocolVersion).toBe("2025-06-18");
    expect(res?.result?.instructions).toContain("stateless");
    expect(res?.result?.instructions).toContain("whoami");
    expect(res?.result?.capabilities).toMatchObject({
      prompts: { listChanged: false },
      resources: { listChanged: false },
    });
  });
});

describe("prompts and resources", () => {
  it("lists and expands the five shop prompts", async () => {
    const list = await call(ctx([]), { jsonrpc: "2.0", id: 1, method: "prompts/list" });
    expect(list?.result?.prompts?.map((p: AnyRec) => p.name)).toEqual([
      "daily_shop_summary",
      "low_stock_review",
      "credit_collection_review",
      "repair_follow_up",
      "month_end_report",
    ]);
    const got = await call(ctx([]), {
      jsonrpc: "2.0",
      id: 2,
      method: "prompts/get",
      params: { name: "credit_collection_review", arguments: { language: "Burmese", minAmount: "50000" } },
    });
    const text = got?.result?.messages?.[0]?.content?.text ?? "";
    expect(got?.result?.messages?.[0]?.role).toBe("user");
    expect(text).toContain("credit_balances");
    expect(text).toContain("Burmese");
    expect(text).toContain("50000");
  });

  it("unknown prompt / non-string argument are structured errors", async () => {
    const unknown = await call(ctx([]), {
      jsonrpc: "2.0",
      id: 1,
      method: "prompts/get",
      params: { name: "nope" },
    });
    expect(unknown?.error?.data?.error).toMatchObject({ code: "NOT_FOUND", field: "name" });
    expect(unknown?.error?.data?.error?.details?.available).toContain("daily_shop_summary");

    const badArg = await call(ctx([]), {
      jsonrpc: "2.0",
      id: 2,
      method: "prompts/get",
      params: { name: "daily_shop_summary", arguments: { date: 20261220 } },
    });
    expect(badArg?.error?.data?.error).toMatchObject({ code: "VALIDATION_ERROR", field: "date" });
  });

  it("resources list/read the guide and scope guide", async () => {
    const list = await call(ctx([]), { jsonrpc: "2.0", id: 1, method: "resources/list" });
    expect(list?.result?.resources?.map((r: AnyRec) => r.uri)).toEqual([
      "maharpos://guide",
      "maharpos://scopes",
    ]);
    const guide = await call(ctx(["finance:read"]), {
      jsonrpc: "2.0",
      id: 2,
      method: "resources/read",
      params: { uri: "maharpos://guide" },
    });
    expect(guide?.result?.contents?.[0]?.text).toContain("Stateless");
    expect(guide?.result?.contents?.[0]?.mimeType).toBe("text/markdown");

    const scopes = await call(ctx(["finance:read"]), {
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: "maharpos://scopes" },
    });
    expect(scopes?.result?.contents?.[0]?.text).toContain("finance:read");
    expect(scopes?.result?.contents?.[0]?.text).toContain("audit-token");

    const unknown = await call(ctx([]), {
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: "maharpos://nope" },
    });
    expect(unknown?.error?.data?.error).toMatchObject({ code: "NOT_FOUND", field: "uri" });
  });
});

describe("rate limit accounting", () => {
  it("counts down remaining, then refuses with retry-after until the window passes", () => {
    const tokenId = `tok-audit-${Date.now()}`;
    const now = 1_700_000_000_000;
    const first = consumeMcpRateLimit(tokenId, now);
    expect(first).toMatchObject({ allowed: true, limit: MCP_RATE_LIMIT, remaining: MCP_RATE_LIMIT - 1 });
    let status = first;
    for (let i = 1; i < MCP_RATE_LIMIT; i++) status = consumeMcpRateLimit(tokenId, now + i);
    expect(status).toMatchObject({ allowed: true, remaining: 0 });
    const refused = consumeMcpRateLimit(tokenId, now + MCP_RATE_LIMIT);
    expect(refused.allowed).toBe(false);
    expect(refused.remaining).toBe(0);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
    expect(refused.resetSeconds).toBe(refused.retryAfterSeconds);
    const later = consumeMcpRateLimit(tokenId, now + 61_000);
    expect(later.allowed).toBe(true);
  });
});

describe("route: protocol header, cache and rate-limit headers", () => {
  const rateLimit = {
    limit: 120,
    remaining: 119,
    resetSeconds: 42,
    retryAfterSeconds: 0,
    allowed: true,
  };
  beforeEach(() => {
    authMock.authenticateMcp.mockReset();
    authMock.authenticateMcp.mockResolvedValue({ ok: true, ctx: ctx(["read"]), rateLimit });
  });

  const post = (headers: Record<string, string>, body: unknown) =>
    POST(
      new NextRequest("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      })
    );

  it("bogus MCP-Protocol-Version is a 400 JSON-RPC structured error", async () => {
    const res = await post(
      { "mcp-protocol-version": "1999-01-01" },
      { jsonrpc: "2.0", id: 1, method: "ping" }
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBeTruthy();
    const body = await res.json();
    expect(body.error.code).toBe(-32600);
    expect(body.error.data.error).toMatchObject({ code: "INVALID_REQUEST", retryable: false });
    expect(body.error.data.error.details.supported).toContain("2025-06-18");
    expect(authMock.authenticateMcp).not.toHaveBeenCalled();
  });

  it("supported / absent protocol version passes; success carries rate-limit + no-store", async () => {
    for (const headers of [{ "mcp-protocol-version": "2025-03-26" }, {}]) {
      const res = await post(headers, { jsonrpc: "2.0", id: 1, method: "ping" });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("ratelimit-limit")).toBe("120");
      expect(res.headers.get("ratelimit-remaining")).toBe("119");
      expect(res.headers.get("ratelimit-reset")).toBe("42");
      expect(res.headers.get("x-request-id")).toBeTruthy();
      expect((await res.json()).result).toEqual({});
    }
  });

  it("initialize issues a session id; any later session id is echoed (stateless)", async () => {
    const init = await post(
      {},
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }
    );
    expect(init.headers.get("mcp-session-id")).toBeTruthy();
    const later = await post(
      { "mcp-session-id": "whatever-the-client-made-up" },
      { jsonrpc: "2.0", id: 2, method: "ping" }
    );
    expect(later.status).toBe(200);
    expect(later.headers.get("mcp-session-id")).toBe("whatever-the-client-made-up");
  });

  it("429 carries Retry-After, remaining 0 and a retryable structured error", async () => {
    authMock.authenticateMcp.mockResolvedValue({
      ok: false,
      status: 429,
      message: "Rate limit: at most 120 MCP requests per minute per token",
      rateLimit: { limit: 120, remaining: 0, resetSeconds: 17, retryAfterSeconds: 17, allowed: false },
    });
    const res = await post({}, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("17");
    expect(res.headers.get("ratelimit-remaining")).toBe("0");
    expect(res.headers.get("ratelimit-reset")).toBe("17");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.error.data.error).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect(body.error.data.error.requestId).toBe(res.headers.get("x-request-id"));
  });

  it("401 and plain GET 405 are no-store with structured errors", async () => {
    authMock.authenticateMcp.mockResolvedValue({
      ok: false,
      status: 401,
      message: "Missing or invalid MCP token",
    });
    const unauthorized = await post({}, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("cache-control")).toBe("no-store");
    expect((await unauthorized.json()).error.data.error.code).toBe("AUTHENTICATION_REQUIRED");

    const plainGet = await GET(new NextRequest("http://localhost/api/mcp"));
    expect(plainGet.status).toBe(405);
    expect(plainGet.headers.get("cache-control")).toBe("no-store");
    expect(plainGet.headers.get("allow")).toContain("POST");
  });

  it("GET SSE sends an immediate : connected heartbeat with no-store + rate headers", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/mcp", {
        headers: { accept: "text/event-stream", "mcp-session-id": "sess-1" },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("ratelimit-remaining")).toBe("119");
    expect(res.headers.get("mcp-session-id")).toBe("sess-1");
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain(": connected");
    await reader.cancel();
  });

  it("DELETE is 204 no-store for any session id", async () => {
    const res = await DELETE(
      new NextRequest("http://localhost/api/mcp", {
        method: "DELETE",
        headers: { "mcp-session-id": "anything" },
      })
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("ratelimit-limit")).toBe("120");
  });
});
