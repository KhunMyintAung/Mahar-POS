import { describe, it, expect, vi } from "vitest";

// readTools queries through @/lib/prisma; stub it (no DB in unit tests).
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { handleMcpRequest, MCP_SERVER_INFO, toolAnnotations } from "../src/lib/mcp/server";
import { readTools } from "../src/lib/mcp/readTools";
import { readMcpResource } from "../src/lib/mcp/prompts";
import { effectiveFineScopes, type McpContext } from "../src/lib/mcp/types";

const ctx = (scopes: McpContext["scopes"]): McpContext => ({
  businessId: "biz-1",
  tokenId: "tok-1",
  tokenName: "reaudit",
  scopes,
  branchIds: [],
});

type Rpc = { result?: { tools?: { name: string }[]; instructions?: string; serverInfo?: { version: string } } };

describe("re-audit: annotations", () => {
  it("update_repair_status (write scope, _status name) is not read-only/idempotent/destructive", () => {
    const a = toolAnnotations({ name: "update_repair_status", title: "Update repair status", scope: "write" });
    expect(a).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  });
  it("read/export stay read-only+idempotent; destructive writes stay destructive", () => {
    expect(toolAnnotations({ name: "list_items", title: "x", scope: "read" }))
      .toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
    expect(toolAnnotations({ name: "export_items_csv", title: "x", scope: "export" }))
      .toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(toolAnnotations({ name: "cancel_sale", title: "x", scope: "sale", destructive: true }))
      .toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
    expect(toolAnnotations({ name: "create_sale", title: "x", scope: "sale" }))
      .toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
  });
});

describe("re-audit: audit:read visibility", () => {
  it("list_audit_logs declares audit:read fine scope", () => {
    const tool = readTools.find((t) => t.name === "list_audit_logs");
    expect(tool).toBeTruthy();
    expect(tool?.fineScope).toBe("audit:read");
  });
  it("audit:read and admin tokens see it in tools/list; coarse read does not", async () => {
    for (const [scopes, visible] of [
      [["audit:read"], true],
      [["admin"], true],
      [["read"], false],
    ] as const) {
      const res = (await handleMcpRequest(
        ctx([...scopes]),
        { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
        readTools,
      )) as Rpc;
      const names = res.result?.tools?.map((t) => t.name) ?? [];
      expect(names.includes("list_audit_logs")).toBe(visible);
    }
  });
  it("whoami effective scopes do not claim audit:read for a read token", () => {
    expect(effectiveFineScopes(["read"])).not.toContain("audit:read");
    expect(effectiveFineScopes(["audit:read"])).toContain("audit:read");
    expect(effectiveFineScopes(["admin"])).toContain("audit:read");
  });
});

describe("re-audit: version + guide", () => {
  it("server version is 1.1.0 in initialize", async () => {
    expect(MCP_SERVER_INFO.version).toBe("1.1.0");
    const res = (await handleMcpRequest(ctx(["read"]), {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    }, [])) as Rpc;
    expect(res.result?.serverInfo?.version).toBe("1.1.0");
    expect(res.result?.instructions).toContain("confirmToken");
    expect(res.result?.instructions).toContain("Batch requests");
    expect(res.result?.instructions).toContain("stateless");
  });
  it("guide resource has no stale admin-bypass text", () => {
    const guide = readMcpResource("maharpos://guide")?.contents[0]?.text ?? "";
    expect(guide).not.toContain("unless the token has the admin scope");
    expect(guide).toContain("confirmToken");
    expect(guide).toContain("Batch requests");
    expect(guide).toContain("audit:read");
  });
});
