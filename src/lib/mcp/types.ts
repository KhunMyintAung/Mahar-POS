import type { ZodType } from "zod";

/** MCP token scopes. `admin` implies all others. */
export const MCP_SCOPES = ["read", "write", "sale", "import", "export", "admin"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export function hasScope(scopes: readonly string[], needed: McpScope): boolean {
  return scopes.includes("admin") || scopes.includes(needed);
}

/** Authenticated MCP caller, resolved from a per-business API token. */
export interface McpContext {
  businessId: string;
  tokenId: string;
  tokenName: string;
  scopes: McpScope[];
  /** Empty = all branches of the business. */
  branchIds: string[];
  createdById?: string | null;
  ip?: string;
  userAgent?: string;
}

export interface McpToolDef {
  name: string;
  title: string;
  description: string;
  scope: McpScope;
  /** JSON Schema for arguments (advertised in tools/list). */
  inputSchema: Record<string, unknown>;
  /** Zod schema used to validate arguments before run(). */
  schema: ZodType;
  /** Destructive tools require scope admin OR args.confirm === true. */
  destructive?: boolean;
  /** Advertised as idempotentHint in tools/list. Defaults to true for
   *  read-scope tools and false for every other scope. */
  idempotent?: boolean;
  run: (ctx: McpContext, args: never) => Promise<unknown>;
}

/** Throw inside a tool to return a clean MCP tool error (isError: true). */
export class McpToolError extends Error {}

/** Resolve the branch a tool should act on, enforcing token branch scope. */
export function resolveBranchId(ctx: McpContext, requested?: string | null): string | undefined {
  if (requested) {
    if (ctx.branchIds.length && !ctx.branchIds.includes(requested)) {
      throw new McpToolError("Branch is outside this token's allowed branches");
    }
    return requested;
  }
  return ctx.branchIds.length === 1 ? ctx.branchIds[0] : undefined;
}

export const MAX_LIST = 200;
export const MAX_EXPORT_ROWS = 5000;

/** Pull the mcp_ token out of request headers. Standard is
 *  `Authorization: Bearer mcp_...` (Claude, ChatGPT, Grok/xAI, Cursor); bot
 *  builders and webhook tools often can only set a custom header, so
 *  `x-api-key: mcp_...` and a bare token in Authorization work too. */
export function extractMcpToken(headers: { get(name: string): string | null }): string | null {
  const authorization = headers.get("authorization")?.trim();
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) return bearer;
  if (authorization?.startsWith("mcp_")) return authorization;
  const apiKey = headers.get("x-api-key")?.trim() || headers.get("api-key")?.trim();
  return apiKey || null;
}
