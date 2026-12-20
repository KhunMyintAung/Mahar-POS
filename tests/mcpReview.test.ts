import { describe, it, expect, vi } from "vitest";
import { z } from "zod";

// extraReadTools queries through @/lib/prisma; these tests never run a tool
// against a database, so stub the client out (also keeps the suite runnable
// before `prisma generate`).
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { handleMcpRequest } from "../src/lib/mcp/server";
import { handleBotRequest } from "../src/lib/mcp/bot";
import { extraReadTools, pageMeta } from "../src/lib/mcp/extraReadTools";
import {
  McpToolError,
  redactSecrets,
  safeErrorDetail,
  type McpContext,
  type McpToolDef,
} from "../src/lib/mcp/types";

const ctx = (scopes: McpContext["scopes"]): McpContext => ({
  businessId: "biz-1",
  tokenId: "tok-1",
  tokenName: "test",
  scopes,
  branchIds: [],
});

type Rpc = {
  result?: {
    tools?: { name: string; outputSchema?: Record<string, unknown> }[];
    isError?: boolean;
    content?: { type: string; text: string }[];
    nextCursor?: string;
  };
};

describe("safe error detail", () => {
  it("keeps the error name and message, so a broken tool says why", () => {
    const detail = safeErrorDetail(
      new TypeError("Cannot read properties of undefined (reading 'condition')")
    );
    expect(detail).toContain("TypeError");
    expect(detail).toContain("condition");
  });

  it("includes a Prisma error code when present", () => {
    const e = Object.assign(new Error("The column `condition` does not exist"), {
      name: "PrismaClientKnownRequestError",
      code: "P2022",
    });
    expect(safeErrorDetail(e)).toContain("[P2022]");
    expect(safeErrorDetail(e)).toContain("condition");
  });

  it("redacts tokens, passwords, bearer credentials and URL credentials", () => {
    const detail = safeErrorDetail(
      new Error(
        "connect failed password=hunter2 token: mcp_abc123XYZ " +
          "Authorization: Bearer secrettokenvalue " +
          "postgres://shop:s3cret@db.example.com:5432/pos api_key=AKIA123456"
      )
    );
    expect(detail).not.toContain("hunter2");
    expect(detail).not.toContain("mcp_abc123XYZ");
    expect(detail).not.toContain("secrettokenvalue");
    expect(detail).not.toContain("s3cret");
    expect(detail).not.toContain("AKIA123456");
    expect(detail).toContain("[redacted]");
  });

  it("drops stack frames and truncates long messages", () => {
    const e = new Error(`boom ${"very long message ".repeat(100)}\n    at run (src/lib/mcp/readTools.ts:405:10)`);
    const detail = safeErrorDetail(e);
    expect(detail).not.toContain("readTools.ts:405");
    expect(detail.length).toBeLessThanOrEqual(300);
    expect(detail.endsWith("…")).toBe(true);
  });

  it("handles non-Error throwables", () => {
    expect(safeErrorDetail("plain string failure")).toContain("plain string failure");
    expect(safeErrorDetail(undefined)).toBe("UnknownError");
    expect(redactSecrets("nothing secret here")).toBe("nothing secret here");
  });
});

describe("unexpected tool errors over MCP and the Bot API", () => {
  const boom: McpToolDef = {
    name: "boom_tool",
    title: "Boom",
    description: "Always fails",
    scope: "read",
    inputSchema: { type: "object", properties: {} },
    schema: z.object({}),
    run: async () => {
      throw Object.assign(new Error("column missing, token=mcp_shouldnotleak"), {
        name: "PrismaClientKnownRequestError",
        code: "P2022",
      });
    },
  };
  const clean: McpToolDef = {
    ...boom,
    name: "clean_tool",
    run: async () => {
      throw new McpToolError("Item not found");
    },
  };

  it("returns the sanitized detail instead of a generic message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = (await handleMcpRequest(
        ctx(["read"]),
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "boom_tool", arguments: {} } },
        [boom, clean]
      )) as Rpc;
      const text = res.result?.content?.[0]?.text ?? "";
      expect(res.result?.isError).toBe(true);
      expect(text).toContain("boom_tool failed:");
      expect(text).toContain("[P2022]");
      expect(text).toContain("column missing");
      expect(text).not.toContain("mcp_shouldnotleak");
      expect(text).not.toContain("failed unexpectedly");
      // The full error is still logged server-side with the tool name.
      expect(spy).toHaveBeenCalledWith(expect.stringContaining("boom_tool"), expect.anything());
    } finally {
      spy.mockRestore();
    }
  });

  it("passes McpToolError through unchanged", async () => {
    const res = (await handleMcpRequest(
      ctx(["read"]),
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "clean_tool", arguments: {} } },
      [boom, clean]
    )) as Rpc;
    expect(res.result?.content?.[0]?.text).toBe("Item not found");
  });

  it("bot API returns the same sanitized detail with status 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const summaryBoom: McpToolDef = { ...boom, name: "dashboard_summary" };
      const res = await handleBotRequest(ctx(["read"]), "summary", {}, [summaryBoom]);
      expect(res.status).toBe(500);
      const message = (res.body as { error: { message: string } }).error.message;
      expect(message).toContain("[P2022]");
      expect(message).not.toContain("mcp_shouldnotleak");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("extra read tools registry", () => {
  const expected = [
    "list_pawns",
    "money_service_summary",
    "daily_close_status",
    "list_stock_counts",
    "list_part_orders",
    "attendance_summary",
    "payroll_summary",
    "list_stock_transfers",
    "list_trade_ins",
  ];

  it("registers exactly the extra tools, all read scope with output schemas", () => {
    expect(extraReadTools.map((t) => t.name)).toEqual(expected);
    for (const t of extraReadTools) {
      expect(t.scope).toBe("read");
      expect(t.outputSchema?.type).toBe("object");
      expect(t.outputSchema?.properties).toBeDefined();
    }
  });

  it("list tools accept limit/offset and advertise them", () => {
    for (const t of extraReadTools.filter((t) => t.name !== "payroll_summary")) {
      const props = (t.inputSchema as { properties: Record<string, unknown> }).properties;
      expect(props.limit, t.name).toBeDefined();
      expect(props.offset, t.name).toBeDefined();
      const parsed = t.schema.parse({ limit: 10, offset: 20 }) as {
        limit: number;
        offset: number;
      };
      expect(parsed.limit).toBe(10);
      expect(parsed.offset).toBe(20);
    }
  });

  it("are visible to a read token and hidden from a write-only token", async () => {
    const read = (await handleMcpRequest(
      ctx(["read"]),
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      extraReadTools
    )) as Rpc;
    expect(read.result?.tools?.map((t) => t.name)).toEqual(["whoami", ...expected]);
    // Specific output schemas are advertised, not the generic one.
    expect(read.result?.tools?.[1].outputSchema?.properties).toBeDefined();

    const write = (await handleMcpRequest(
      ctx(["write"]),
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      extraReadTools
    )) as Rpc;
    expect(write.result?.tools?.map((t) => t.name)).toEqual(["whoami"]);
  });

  it("tools without an outputSchema still advertise the generic schema", async () => {
    const plain: McpToolDef = {
      name: "plain_tool",
      title: "Plain",
      description: "No output schema",
      scope: "read",
      inputSchema: { type: "object", properties: {} },
      schema: z.object({}),
      run: async () => ({ ok: true }),
    };
    const res = (await handleMcpRequest(
      ctx(["read"]),
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      [plain]
    )) as Rpc;
    expect(res.result?.tools?.[1].outputSchema).toEqual({
      type: "object",
      additionalProperties: true,
    });
  });
});

describe("pageMeta pagination helper", () => {
  it("reports hasMore and nextOffset while pages remain", () => {
    expect(pageMeta(423, 0, 200)).toEqual({
      total: 423,
      offset: 0,
      hasMore: true,
      nextOffset: 200,
    });
    expect(pageMeta(423, 200, 200).nextOffset).toBe(400);
  });

  it("ends cleanly on the last page and on an empty result", () => {
    expect(pageMeta(423, 400, 23)).toEqual({
      total: 423,
      offset: 400,
      hasMore: false,
      nextOffset: null,
    });
    expect(pageMeta(0, 0, 0)).toEqual({ total: 0, offset: 0, hasMore: false, nextOffset: null });
  });
});
