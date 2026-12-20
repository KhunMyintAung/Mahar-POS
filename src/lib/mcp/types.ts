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
