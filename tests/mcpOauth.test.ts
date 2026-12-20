import { describe, it, expect } from "vitest";
import {
  authorizationServerMetadata,
  isValidRedirectUri,
  parseOAuthScopes,
  pkceChallenge,
  protectedResourceMetadata,
  verifyPkce,
} from "../src/lib/mcp/oauth";
import { handleMcpRequest, MCP_PROTOCOL_VERSIONS } from "../src/lib/mcp/server";
import type { McpContext } from "../src/lib/mcp/types";

const ctx: McpContext = {
  businessId: "biz-1", tokenId: "tok-1", tokenName: "test", scopes: ["admin"], branchIds: [],
};

describe("mcp oauth helpers", () => {
  it("PKCE S256 matches RFC 7636 appendix B", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(pkceChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(verifyPkce(verifier, pkceChallenge(verifier))).toBe(true);
    expect(verifyPkce("wrong-verifier-wrong-verifier-wrong-verifie", pkceChallenge(verifier))).toBe(false);
  });

  it("validates redirect URIs", () => {
    expect(isValidRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(isValidRedirectUri("http://localhost:3118/callback")).toBe(true);
    expect(isValidRedirectUri("http://127.0.0.1:8080/cb")).toBe(true);
    expect(isValidRedirectUri("cursor://oauth/callback")).toBe(true);
    expect(isValidRedirectUri("http://evil.example.com/cb")).toBe(false);
    expect(isValidRedirectUri("https://example.com/cb#frag")).toBe(false);
    expect(isValidRedirectUri("https://user:pass@example.com/cb")).toBe(false);
    expect(isValidRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isValidRedirectUri("not a url")).toBe(false);
  });

  it("parses scopes", () => {
    expect(parseOAuthScopes(null)).toEqual([]);
    expect(parseOAuthScopes("read write read")).toEqual(["read", "write"]);
    expect(parseOAuthScopes("read bogus")).toBeNull();
  });

  it("metadata documents point at the MCP resource and OAuth endpoints", () => {
    const prm = protectedResourceMetadata("https://app.maharpos.shop/");
    expect(prm.resource).toBe("https://app.maharpos.shop/api/mcp");
    expect(prm.authorization_servers).toEqual(["https://app.maharpos.shop"]);
    const asm = authorizationServerMetadata("https://app.maharpos.shop");
    expect(asm.issuer).toBe("https://app.maharpos.shop");
    expect(asm.authorization_endpoint).toContain("/oauth/authorize");
    expect(asm.token_endpoint).toContain("/oauth/token");
    expect(asm.registration_endpoint).toContain("/oauth/register");
    expect(asm.code_challenge_methods_supported).toEqual(["S256"]);
  });
});

describe("mcp protocol compatibility", () => {
  it("echoes every supported protocol version", async () => {
    for (const v of MCP_PROTOCOL_VERSIONS) {
      const res = (await handleMcpRequest(ctx, {
        jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: v },
      }, [])) as { result: { protocolVersion: string } };
      expect(res.result.protocolVersion).toBe(v);
    }
    expect(MCP_PROTOCOL_VERSIONS).toEqual(
      expect.arrayContaining(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"])
    );
  });

  it("paginates tools/list with cursor and full annotations", async () => {
    const { z } = await import("zod");
    const many = Array.from({ length: 60 }, (_, i) => ({
      name: `tool_${i}`, title: `Tool ${i}`, description: "d", scope: "read" as const,
      inputSchema: { type: "object", properties: {} }, schema: z.object({}),
      run: async () => ({}),
    }));
    const page1 = (await handleMcpRequest(ctx, { jsonrpc: "2.0", id: 1, method: "tools/list" }, many)) as {
      result: { tools: { annotations: Record<string, unknown>; outputSchema?: unknown }[]; nextCursor?: string };
    };
    expect(page1.result.tools).toHaveLength(50);
    expect(page1.result.nextCursor).toBeTruthy();
    expect(page1.result.tools[0].annotations).toMatchObject({
      readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
    });
    expect(page1.result.tools[0].outputSchema).toBeDefined();
    const page2 = (await handleMcpRequest(ctx, {
      jsonrpc: "2.0", id: 2, method: "tools/list", params: { cursor: page1.result.nextCursor },
    }, many)) as { result: { tools: unknown[]; nextCursor?: string } };
    expect(page2.result.tools).toHaveLength(10);
    expect(page2.result.nextCursor).toBeUndefined();
    const bad = (await handleMcpRequest(ctx, {
      jsonrpc: "2.0", id: 3, method: "tools/list", params: { cursor: "!!bogus!!" },
    }, many)) as { error?: { code: number } };
    expect(bad.error?.code).toBe(-32602);
  });
});
