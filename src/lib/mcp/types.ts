import type { ZodType } from "zod";

/** Coarse MCP token scopes (the original set). `admin` implies all others.
 *  Kept as-is so token creation / OAuth scope lists that enumerate MCP_SCOPES
 *  keep offering the familiar coarse choices. */
export const MCP_SCOPES = ["read", "write", "sale", "import", "export", "admin"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** Fine-grained scopes: a token may carry e.g. only `finance:read` instead of
 *  the coarse `read`. A tool accepts its coarse `scope` OR its fine scope
 *  (see hasToolScope); `admin` implies everything. Fine `:read` includes the
 *  matching CSV export tool and fine `:write` the matching CSV import tool —
 *  the domain, not the file format, is what the grant is about. */
export const MCP_FINE_SCOPES = [
  "finance:read",
  "finance:write",
  "hr:read",
  "hr:write",
  "customers:read",
  "customers:write",
  "inventory:read",
  "inventory:write",
  "pos:read",
  "pos:write",
  "repairs:read",
  "repairs:write",
  "reports:read",
  "suppliers:read",
  "suppliers:write",
  "partners:read",
  "partners:write",
  "audit:read",
] as const;
export type McpFineScope = (typeof MCP_FINE_SCOPES)[number];

/** Every scope string a stored token may carry, coarse or fine. */
export const MCP_ALL_SCOPES = [...MCP_SCOPES, ...MCP_FINE_SCOPES] as const;
export type McpAnyScope = (typeof MCP_ALL_SCOPES)[number];

export function isMcpScope(value: unknown): value is McpAnyScope {
  return typeof value === "string" && (MCP_ALL_SCOPES as readonly string[]).includes(value);
}

export function hasScope(scopes: readonly string[], needed: McpAnyScope): boolean {
  return scopes.includes("admin") || scopes.includes(needed);
}

/** May this token run this tool? Yes with `admin`, the tool's coarse scope, or
 *  the tool's fine scope (declared on the tool or mapped by name in server.ts
 *  and passed in as `fineScope`). Note the coarse scopes do NOT cross-grant:
 *  a `write` token does not gain `pos:write` (sales stay behind `sale`), and a
 *  `read` token is checked against the coarse scope directly, not via fines. */
export function hasToolScope(
  scopes: readonly string[],
  tool: { scope: McpScope; fineScope?: McpFineScope | null }
): boolean {
  if (scopes.includes("admin") || scopes.includes(tool.scope)) return true;
  return Boolean(tool.fineScope && scopes.includes(tool.fineScope));
}

/** The fine scopes a token effectively holds, expanding coarse grants, for
 *  display (whoami / scope guide) — not for authorization decisions, which
 *  use hasToolScope. `write` expands to every `:write` except `pos:write`
 *  (sales need `sale`); `export` adds every `:read` domain it can export. */
export function effectiveFineScopes(scopes: readonly string[]): McpFineScope[] {
  if (scopes.includes("admin")) return [...MCP_FINE_SCOPES];
  const out = new Set<McpFineScope>();
  for (const s of scopes) {
    if ((MCP_FINE_SCOPES as readonly string[]).includes(s)) out.add(s as McpFineScope);
  }
  if (scopes.includes("read") || scopes.includes("export")) {
    // audit:read is NOT implied by read/export: list_audit_logs needs
    // audit:read or admin, so whoami must not claim it for a read token.
    for (const s of MCP_FINE_SCOPES) if (s.endsWith(":read") && s !== "audit:read") out.add(s);
  }
  if (scopes.includes("write")) {
    for (const s of MCP_FINE_SCOPES) if (s.endsWith(":write") && s !== "pos:write") out.add(s);
  }
  if (scopes.includes("sale")) out.add("pos:write");
  if (scopes.includes("import")) {
    out.add("inventory:write");
    out.add("customers:write");
  }
  return MCP_FINE_SCOPES.filter((s) => out.has(s));
}

/** Authenticated MCP caller, resolved from a per-business API token. */
export interface McpContext {
  businessId: string;
  tokenId: string;
  tokenName: string;
  scopes: McpAnyScope[];
  /** Empty = all branches of the business. */
  branchIds: string[];
  createdById?: string | null;
  /** Per-request id (x-request-id), set by dispatch so audit rows carry it. */
  requestId?: string;
  ip?: string;
  userAgent?: string;
}

export interface McpToolDef {
  name: string;
  title: string;
  description: string;
  scope: McpScope;
  /** Optional fine-grained alternative to `scope`: a token holding only this
   *  scope may also run the tool. When omitted, server.ts maps one from the
   *  tool name's category; set explicitly to override that mapping, or to
   *  null to require the coarse scope (or admin) only. */
  fineScope?: McpFineScope | null;
  /** JSON Schema for arguments (advertised in tools/list). */
  inputSchema: Record<string, unknown>;
  /** JSON Schema for the result (advertised in tools/list). Optional: tools
   *  without one advertise a generic object schema. */
  outputSchema?: Record<string, unknown>;
  /** Zod schema used to validate arguments before run(). */
  schema: ZodType;
  /** Destructive tools require confirm:true or a preview confirmToken, admin included. */
  destructive?: boolean;
  /** Advertised as idempotentHint in tools/list. Defaults to true for
   *  read-scope tools and false for every other scope. */
  idempotent?: boolean;
  run: (ctx: McpContext, args: never) => Promise<unknown>;
}

/** Stable machine-readable error codes carried in structuredContent.error.
 *  Defined here (not errors.ts) so McpToolError can carry one without a
 *  circular import; errors.ts re-exports this type and the helpers. */
export const MCP_ERROR_CODES = [
  "VALIDATION_ERROR",
  "SCOPE_REQUIRED",
  "CONFIRMATION_REQUIRED",
  "NOT_FOUND",
  "CONFLICT",
  "FORBIDDEN",
  "BRANCH_NOT_ALLOWED",
  "AUTHENTICATION_REQUIRED",
  "RATE_LIMITED",
  "UNKNOWN_TOOL",
  "INVALID_REQUEST",
  "METHOD_NOT_FOUND",
  "INTERNAL_ERROR",
] as const;
export type McpErrorCode = (typeof MCP_ERROR_CODES)[number];

export interface McpToolErrorOptions {
  code?: McpErrorCode;
  /** Argument/field the error is about, e.g. "amount" or "lines.0.qty". */
  field?: string;
  /** True when retrying the same call later may succeed (rate limit, …). */
  retryable?: boolean;
  /** Extra structured detail, e.g. { requiredScope, currentScopes }. */
  details?: Record<string, unknown>;
}

/** Throw inside a tool to return a clean MCP tool error (isError: true).
 *  Pass options to pin the structured error code/field; without them the
 *  server classifies from the message (see errors.ts classifyMcpError).
 *  Prefer the `mcpToolError(code, message, opts)` helper from errors.ts. */
export class McpToolError extends Error {
  readonly code?: McpErrorCode;
  readonly field?: string;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
  constructor(message: string, options?: McpToolErrorOptions) {
    super(message);
    this.name = "McpToolError";
    this.code = options?.code;
    this.field = options?.field;
    this.retryable = options?.retryable;
    this.details = options?.details;
  }
}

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
      throw new McpToolError("Branch is outside this token's allowed branches", {
        code: "BRANCH_NOT_ALLOWED",
        field: "branchId",
      });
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
