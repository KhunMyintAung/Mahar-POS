import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../prisma";
import {
  extractMcpToken,
  isMcpScope,
  MCP_ALL_SCOPES,
  type McpAnyScope,
  type McpContext,
} from "./types";

export { MCP_ALL_SCOPES };

export { extractMcpToken };

/** Bearer tokens for the MCP server: "mcp_" + 32 random bytes, base64url. Only the
 *  SHA-256 hash is stored (McpToken.tokenHash), so a leaked database leaks no tokens. */
export const MCP_TOKEN_PREFIX = "mcp_";

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A fresh token and the hash to store for it. The token itself is shown once. */
export function generateMcpToken(): { token: string; tokenHash: string } {
  const token = MCP_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, tokenHash: hashMcpToken(token) };
}

/** scopes / branchIds are Json columns; read them defensively. Both coarse
 *  scopes (read, write, …) and fine scopes (finance:read, …) are kept;
 *  anything unrecognized is dropped rather than trusted. */
export function parseScopes(value: unknown): McpAnyScope[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isMcpScope);
}

export function parseBranchIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.length > 0);
}

/** The shape the settings UI sees: everything except the hash. */
export function publicMcpToken(row: {
  id: string;
  name: string;
  scopes: unknown;
  branchIds: unknown;
  createdById?: string | null;
  lastUsedAt?: Date | null;
  expiresAt?: Date | null;
  revokedAt?: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    scopes: parseScopes(row.scopes),
    branchIds: parseBranchIds(row.branchIds),
    createdById: row.createdById ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

// --- Rate limit: per token, in memory. One process serves the shop, so a Map is enough;
// it resets on restart, which only ever loosens the limit briefly.
export const MCP_RATE_LIMIT = 120; // requests
export const MCP_RATE_WINDOW_MS = 60_000; // per minute
const hits = new Map<string, number[]>();

/** Rate-limit state for the RateLimit-* response headers. `resetSeconds` is
 *  seconds until the oldest hit leaves the window (the draft header's delta
 *  form), `retryAfterSeconds` the same value when limited, else 0. */
export interface McpRateLimitStatus {
  limit: number;
  remaining: number;
  resetSeconds: number;
  retryAfterSeconds: number;
  allowed: boolean;
}

function rateStatus(recent: number[], now: number, allowed: boolean): McpRateLimitStatus {
  const oldest = recent[0];
  const resetSeconds =
    oldest === undefined
      ? Math.ceil(MCP_RATE_WINDOW_MS / 1000)
      : Math.max(1, Math.ceil((oldest + MCP_RATE_WINDOW_MS - now) / 1000));
  return {
    limit: MCP_RATE_LIMIT,
    remaining: Math.max(0, MCP_RATE_LIMIT - recent.length),
    resetSeconds,
    retryAfterSeconds: allowed ? 0 : resetSeconds,
    allowed,
  };
}

/** Record a request for this token if the limit allows, and report the state
 *  for response headers either way. */
export function consumeMcpRateLimit(tokenId: string, now = Date.now()): McpRateLimitStatus {
  const recent = (hits.get(tokenId) ?? []).filter((t) => now - t < MCP_RATE_WINDOW_MS);
  if (recent.length >= MCP_RATE_LIMIT) {
    hits.set(tokenId, recent);
    return rateStatus(recent, now, false);
  }
  recent.push(now);
  hits.set(tokenId, recent);
  // Keep the map from growing with dead tokens.
  if (hits.size > 1000) {
    for (const [id, times] of hits) {
      if (!times.some((t) => now - t < MCP_RATE_WINDOW_MS)) hits.delete(id);
    }
  }
  return rateStatus(recent, now, true);
}

/** True when this token may make another request now (and records the request). */
export function checkMcpRateLimit(tokenId: string, now = Date.now()): boolean {
  return consumeMcpRateLimit(tokenId, now).allowed;
}

/** RateLimit-Limit / -Remaining / -Reset header values for a status. */
export function rateLimitHeaders(status: McpRateLimitStatus): Record<string, string> {
  return {
    "ratelimit-limit": String(status.limit),
    "ratelimit-remaining": String(status.remaining),
    "ratelimit-reset": String(status.resetSeconds),
  };
}

export type McpAuthResult =
  | { ok: true; ctx: McpContext; rateLimit: McpRateLimitStatus }
  | { ok: false; status: 401 | 429; message: string; rateLimit?: McpRateLimitStatus };

/** Authenticate an MCP request from its Authorization header. No session cookie: the
 *  bearer token alone decides the business, scopes and branches. Pass a full
 *  Headers object to also accept the x-api-key fallback (bot builders). */
export async function authenticateMcp(
  authorization: string | { get(name: string): string | null } | null,
  meta?: { ip?: string; userAgent?: string }
): Promise<McpAuthResult> {
  const token =
    authorization && typeof authorization === "object"
      ? extractMcpToken(authorization)
      : authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ||
        (authorization?.trim().startsWith(MCP_TOKEN_PREFIX) ? authorization.trim() : null);
  if (!token || !token.startsWith(MCP_TOKEN_PREFIX)) {
    return { ok: false, status: 401, message: "Missing or invalid MCP token. Send Authorization: Bearer mcp_..." };
  }
  const row = await prisma.mcpToken.findUnique({ where: { tokenHash: hashMcpToken(token) } });
  if (!row || row.revokedAt) {
    return { ok: false, status: 401, message: "This MCP token is not valid or has been revoked" };
  }
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    return { ok: false, status: 401, message: "This MCP token has expired" };
  }
  const rateLimit = consumeMcpRateLimit(row.id);
  if (!rateLimit.allowed) {
    return {
      ok: false,
      status: 429,
      message: `Rate limit: at most ${MCP_RATE_LIMIT} MCP requests per minute per token`,
      rateLimit,
    };
  }
  // Note the use, at most once a minute per token, without slowing the request down.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    prisma.mcpToken
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch((e: unknown) => console.error("[mcp] lastUsedAt update failed", e));
  }
  return {
    ok: true,
    rateLimit,
    ctx: {
      businessId: row.businessId,
      tokenId: row.id,
      tokenName: row.name,
      scopes: parseScopes(row.scopes),
      branchIds: parseBranchIds(row.branchIds),
      createdById: row.createdById ?? null,
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    },
  };
}
