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
  /** JSON Schema for the result (advertised in tools/list). Optional: tools
   *  without one advertise a generic object schema. */
  outputSchema?: Record<string, unknown>;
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

const MAX_ERROR_DETAIL = 300;

/** Redact anything credential-shaped from an error message before it leaves
 *  the server: bearer/mcp_ tokens, JWTs, key=value secrets, credentials in
 *  URLs, and long opaque token-like strings. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\bmcp_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted]")
    .replace(
      /\b(password|passwd|pwd|token|secret|api[-_ ]?key|authorization|cookie|session)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
      "$1$2[redacted]"
    )
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1[redacted]@")
    .replace(/\b[A-Za-z0-9_-]{48,}\b/g, "[redacted]");
}

/**
 * Safe, useful detail for an unexpected tool failure: error name, a Prisma
 * error code when present (e.g. P2022), and the message with secrets
 * redacted, stack frames dropped, and length truncated. The full error is
 * still logged server-side by the caller; this is only what the client sees,
 * so a broken tool says *why* instead of a generic "failed unexpectedly".
 */
export function safeErrorDetail(error: unknown): string {
  const name =
    error instanceof Error && error.name ? error.name : typeof error === "string" ? "Error" : "UnknownError";
  const rawMessage =
    error instanceof Error ? error.message : typeof error === "string" ? error : String(error ?? "");
  // Drop stack frames ("    at fn (file:line)") and collapse whitespace;
  // Prisma messages are multi-line, so keep the lines joined but bounded.
  const message = redactSecrets(
    rawMessage
      .split("\n")
      .filter((line) => !/^\s*at\s+\S/.test(line))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
  );
  const code = (error as { code?: unknown } | null)?.code;
  const prismaCode = typeof code === "string" && /^P\d{4}$/.test(code) ? ` [${code}]` : "";
  const detail = message ? `${name}${prismaCode}: ${message}` : `${name}${prismaCode}`;
  return detail.length > MAX_ERROR_DETAIL ? `${detail.slice(0, MAX_ERROR_DETAIL - 1)}…` : detail;
}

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
