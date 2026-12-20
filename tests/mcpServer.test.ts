import { describe, it, expect } from "vitest";
import { z } from "zod";
import { handleMcpRequest } from "../src/lib/mcp/server";
import { McpToolError, type McpContext, type McpToolDef } from "../src/lib/mcp/types";

const ctx = (scopes: McpContext["scopes"]): McpContext => ({
  businessId: "biz-1",
  tokenId: "tok-1",
  tokenName: "test",
  scopes,
  branchIds: [],
});

const tools: McpToolDef[] = [
  {
    name: "list_items",
    title: "List items",
    description: "List items",
    scope: "read",
    inputSchema: { type: "object", properties: { q: { type: "string" } } },
    schema: z.object({ q: z.string().optional() }),
    run: async (_ctx, args: { q?: string }) => ({ items: [args.q ?? "all"], totalMinor: 150000n }),
  },
  {
    name: "create_sale",
    title: "Create sale",
    description: "Create a sale",
    scope: "sale",
    inputSchema: { type: "object", properties: {} },
    schema: z.object({}),
    run: async () => ({ ok: true }),
  },
  {
    name: "delete_item",
    title: "Delete item",
    description: "Delete an item",
    scope: "write",
    destructive: true,
    inputSchema: { type: "object", properties: { id: { type: "string" }, confirm: { type: "boolean" } } },
    schema: z.object({ id: z.string(), confirm: z.boolean().optional() }),
    run: async (_ctx, args: { id: string }) => {
      if (args.id === "missing") throw new McpToolError("Item not found");
      return { deleted: args.id };
    },
  },
];

type Rpc = {
  jsonrpc: string;
  id: unknown;
  result?: {
    protocolVersion?: string;
    serverInfo?: { name: string };
    capabilities?: { tools?: unknown };
    prompts?: unknown[];
    resources?: unknown[];
    tools?: { name: string; inputSchema: { type: string } }[];
    isError?: boolean;
    content?: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
  };
  error?: { code: number; message: string };
};

const call = (c: McpContext, body: unknown) => handleMcpRequest(c, body, tools) as Promise<Rpc | null>;

describe("mcp server dispatch", () => {
  it("negotiates initialize and echoes a supported protocol version", async () => {
    const res = await call(ctx(["read"]), {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test" } },
    });
    expect(res?.result?.protocolVersion).toBe("2024-11-05");
    expect(res?.result?.serverInfo?.name).toBe("mahar-pos");
    expect(res?.result?.capabilities?.tools).toBeDefined();

    const newer = await call(ctx(["read"]), {
      jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" },
    });
    expect(newer?.result?.protocolVersion).toBe("2025-11-25");
  });

  it("answers ping, prompts/resources, and stays silent on notifications", async () => {
    expect((await call(ctx(["read"]), { jsonrpc: "2.0", id: 1, method: "ping" }))?.result).toEqual({});
    expect((await call(ctx(["read"]), { jsonrpc: "2.0", id: 2, method: "prompts/list" }))?.result?.prompts?.length).toBeGreaterThan(0);
    expect((await call(ctx(["read"]), { jsonrpc: "2.0", id: 3, method: "resources/list" }))?.result?.resources?.length).toBeGreaterThan(0);
    expect(await call(ctx(["read"]), { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  });

  it("lists only the tools the token's scopes allow", async () => {
    const read = await call(ctx(["read"]), { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(read?.result?.tools?.map((t) => t.name)).toEqual(["whoami", "list_items"]);
    expect(read?.result?.tools?.[1].inputSchema.type).toBe("object");

    const admin = await call(ctx(["admin"]), { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(admin?.result?.tools).toHaveLength(4);
  });

  it("runs a tool and returns text plus structuredContent, BigInt as string", async () => {
    const res = await call(ctx(["read"]), {
      jsonrpc: "2.0", id: 7, method: "tools/call",
      params: { name: "list_items", arguments: { q: "rice" } },
    });
    expect(res?.id).toBe(7);
    expect(res?.result?.isError).toBeUndefined();
    expect(JSON.parse(res?.result?.content?.[0]?.text ?? "")).toEqual({ items: ["rice"], totalMinor: "150000" });
    expect(res?.result?.structuredContent).toEqual({ items: ["rice"], totalMinor: "150000" });
  });

  it("denies a tool outside the token's scopes as an isError result", async () => {
    const res = await call(ctx(["read"]), {
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_sale", arguments: {} },
    });
    expect(res?.error).toBeUndefined();
    expect(res?.result?.isError).toBe(true);
    expect(res?.result?.content?.[0]?.text ?? "").toContain('"sale" scope');
  });

  it("gates destructive tools behind confirm, admin included", async () => {
    const denied = await call(ctx(["write"]), {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "delete_item", arguments: { id: "i1" } },
    });
    expect(denied?.result?.isError).toBe(true);
    expect(denied?.result?.content?.[0]?.text ?? "").toContain("confirm");

    const confirmed = await call(ctx(["write"]), {
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "delete_item", arguments: { id: "i1", confirm: true } },
    });
    expect(confirmed?.result?.structuredContent).toEqual({ deleted: "i1" });

    const admin = await call(ctx(["admin"]), {
      jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "delete_item", arguments: { id: "i2" } },
    });
    expect(admin?.result?.isError).toBe(true);
  });

  it("turns McpToolError and bad arguments into isError results", async () => {
    const notFound = await call(ctx(["admin"]), {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "delete_item", arguments: { id: "missing", confirm: true } },
    });
    expect(notFound?.result?.isError).toBe(true);
    expect(notFound?.result?.content?.[0]?.text ?? "").toBe("Item not found");

    const badArgs = await call(ctx(["read"]), {
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "list_items", arguments: { q: 42 } },
    });
    expect(badArgs?.result?.isError).toBe(true);
    expect(badArgs?.result?.content?.[0]?.text ?? "").toContain("Invalid arguments");
  });

  it("errors on unknown tool and unknown method", async () => {
    const tool = await call(ctx(["admin"]), {
      jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "nope", arguments: {} },
    });
    expect(tool?.error?.code).toBe(-32602);

    const method = await call(ctx(["admin"]), { jsonrpc: "2.0", id: 2, method: "bogus/method" });
    expect(method?.error?.code).toBe(-32601);
  });

  it("handles batches, dropping notification responses", async () => {
    const res = (await handleMcpRequest(ctx(["read"]), [
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ], tools)) as Rpc[];
    expect(res).toHaveLength(2);
    expect(res.map((r) => r.id)).toEqual([1, 2]);
  });
});
