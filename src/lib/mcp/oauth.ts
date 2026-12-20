import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { MCP_ALL_SCOPES, MCP_SCOPES, type McpAnyScope, type McpScope } from "./types";

/**
 * OAuth 2.1 authorization-server helpers for the MCP endpoint (/api/mcp).
 *
 * This module is deliberately free of database and Next.js imports so the pure
 * helpers can be unit-tested directly; the route handlers under src/app/oauth
 * and src/app/.well-known do the persistence. Only SHA-256 hashes of codes,
 * refresh tokens and client secrets are ever stored (same rule as McpToken).
 */

export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
export const OAUTH_REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600; // 30 days
export const OAUTH_CODE_TTL_SECONDS = 5 * 60; // 5 minutes

export const OAUTH_GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
export const OAUTH_TOKEN_ENDPOINT_AUTH_METHODS = [
  "none",
  "client_secret_basic",
  "client_secret_post",
] as const;
export type OAuthTokenEndpointAuthMethod =
  (typeof OAUTH_TOKEN_ENDPOINT_AUTH_METHODS)[number];

/** Every MCP scope, as advertised in the discovery metadata. */
export const OAUTH_SCOPES_SUPPORTED: McpAnyScope[] = [...MCP_ALL_SCOPES];

function stripTrailingSlashes(origin: string): string {
  return origin.replace(/\/+$/, "");
}

/** RFC 9728 protected-resource metadata for the MCP endpoint. */
export function protectedResourceMetadata(origin: string) {
  const base = stripTrailingSlashes(origin);
  return {
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    scopes_supported: [...OAUTH_SCOPES_SUPPORTED],
    bearer_methods_supported: ["header"],
  };
}

/** RFC 8414 authorization-server metadata. */
export function authorizationServerMetadata(origin: string) {
  const base = stripTrailingSlashes(origin);
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: [...OAUTH_GRANT_TYPES],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: [...OAUTH_TOKEN_ENDPOINT_AUTH_METHODS],
    scopes_supported: [...OAUTH_SCOPES_SUPPORTED],
  };
}

/**
 * Parse a space-separated OAuth `scope` value.
 * Returns the scopes (de-duplicated, request order kept), [] when the value is
 * absent/empty (so callers can tell "omitted" from "asked for read"), or null
 * when any token is not an MCP scope.
 */
export function parseOAuthScopes(
  value: string | null | undefined
): McpAnyScope[] | null {
  if (value === null || value === undefined) return [];
  const tokens = value.split(/\s+/).filter(Boolean);
  const scopes: McpAnyScope[] = [];
  for (const token of tokens) {
    if (!(MCP_ALL_SCOPES as readonly string[]).includes(token)) return null;
    if (!scopes.includes(token as McpAnyScope)) scopes.push(token as McpAnyScope);
  }
  return scopes;
}

/** Schemes that are never a private-use redirect scheme. */
const FORBIDDEN_REDIRECT_SCHEMES = new Set([
  "javascript",
  "data",
  "vbscript",
  "file",
  "blob",
  "about",
  "ws",
  "wss",
  "ftp",
  "chrome",
  "chrome-extension",
  "moz-extension",
  "view-source",
]);

/**
 * A redirect URI we will register (RFC 6749 §3.1.2 + RFC 8252):
 * - https anywhere,
 * - http only on loopback (localhost / 127.0.0.1 / [::1], any port),
 * - or a private-use custom scheme (e.g. com.example.app:/callback, cursor://…).
 * Fragments and userinfo are never allowed.
 */
export function isValidRedirectUri(value: unknown): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    return false;
  }
  // No whitespace/control characters, and no fragment (even an empty "#").
  if (/[\s\u0000-\u001f\u007f]/.test(value) || value.includes("#")) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme === "https") return url.hostname.length > 0;
  if (scheme === "http") {
    return ["localhost", "127.0.0.1", "[::1]"].includes(
      url.hostname.toLowerCase()
    );
  }
  if (FORBIDDEN_REDIRECT_SCHEMES.has(scheme)) return false;
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return false;
  // Something must follow the scheme: "com.example.app:" alone is not a redirect.
  return value.slice(scheme.length + 1).length > 0;
}

/** PKCE S256: BASE64URL(SHA256(verifier)). */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Constant-time string comparison (lengths must match to compare at all). */
export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Verify a PKCE code_verifier against the stored S256 code_challenge. */
export function verifyPkce(
  verifier: string | null | undefined,
  challenge: string | null | undefined
): boolean {
  if (!verifier || !challenge) return false;
  // RFC 7636: verifier is 43-128 chars of [A-Z a-z 0-9 - . _ ~].
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  return timingSafeEqualString(pkceChallenge(verifier), challenge);
}

/** SHA-256 hex — the only form in which codes/secrets/refresh tokens are stored. */
export function hashOAuthValue(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function generateOAuthClientId(): string {
  return "mcp_client_" + randomBytes(24).toString("base64url");
}

export function generateOAuthClientSecret(): string {
  return "mcp_secret_" + randomBytes(32).toString("base64url");
}

export function generateOAuthCode(): string {
  return "mcp_code_" + randomBytes(32).toString("base64url");
}

export function generateOAuthRefreshToken(): string {
  return "mcp_refresh_" + randomBytes(32).toString("base64url");
}

/** Read a Json string-array column (redirectUris, grantTypes, branchIds) defensively. */
export function parseOAuthStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.length > 0);
}

/** Escape a value for interpolation into the consent / error HTML pages. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The public origin of this deployment as the caller reached it: the forwarded
 * host/proto behind the proxy, else the request URL's own origin. Discovery
 * metadata and the RFC 8707 `resource` check are both derived from this, so
 * they always agree with each other.
 */
export function requestOrigin(req: {
  url: string;
  headers: { get(name: string): string | null };
}): string {
  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || req.headers.get("host")?.trim();
  if (host && /^[A-Za-z0-9.\-_:[\]]+$/.test(host)) {
    const forwardedProto = req.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    let proto = forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : null;
    if (!proto) {
      try {
        proto = new URL(req.url).protocol.replace(/:$/, "");
      } catch {
        proto = "https";
      }
    }
    return `${proto}://${host}`;
  }
  try {
    return new URL(req.url).origin;
  } catch {
    return "";
  }
}

/** CORS for the machine-facing OAuth endpoints (metadata, DCR, token, revoke). */
export const OAUTH_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};

export function oauthCorsPreflight(): Response {
  return new Response(null, { status: 204, headers: { ...OAUTH_CORS_HEADERS } });
}

export function oauthJson(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      ...OAUTH_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

/** An RFC 6749 §5.2 error body: { error, error_description }. */
export function oauthError(
  error: string,
  description: string,
  status = 400,
  extraHeaders: Record<string, string> = {}
): Response {
  return oauthJson(
    { error, error_description: description },
    status,
    extraHeaders
  );
}

/**
 * Read OAuth parameters from a POST body: form-urlencoded (the standard) or
 * JSON (some clients). Returns a flat string map; repeated fields keep the
 * first value. Never throws — an unreadable body reads as no parameters.
 */
export async function readOAuthParams(
  req: Request
): Promise<Record<string, string>> {
  const text = await req.text().catch(() => "");
  if (!text) return {};
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json") || text.trimStart().startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const params: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string") params[key] = value;
        else if (typeof value === "number" || typeof value === "boolean") {
          params[key] = String(value);
        }
      }
      return params;
    } catch {
      // Fall through to form parsing.
    }
  }
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(text)) {
    if (!(key in params)) params[key] = value;
  }
  return params;
}
