import { prisma, type Tx } from "@/lib/prisma";
import { generateMcpToken, parseBranchIds, parseScopes } from "@/lib/mcp/auth";
import type { McpScope } from "@/lib/mcp/types";
import {
  OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  OAUTH_REFRESH_TOKEN_TTL_SECONDS,
  generateOAuthRefreshToken,
  hashOAuthValue,
  oauthCorsPreflight,
  oauthError,
  oauthJson,
  parseOAuthScopes,
  parseOAuthStringArray,
  readOAuthParams,
  requestOrigin,
  timingSafeEqualString,
  verifyPkce,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/**
 * OAuth 2.1 token endpoint. Access tokens are ordinary McpToken rows (1 hour),
 * so /api/mcp authenticates them exactly like a hand-created token; refresh
 * tokens (30 days) rotate on every use.
 */

type Client = {
  clientId: string;
  clientSecretHash: string | null;
  name: string;
  grantTypes: unknown;
  tokenEndpointAuthMethod: string;
};

type ClientAuth =
  | { ok: true; client: Client }
  | { ok: false; response: Response };

function invalidClient(description: string, basicAttempted: boolean): Response {
  return oauthError(
    "invalid_client",
    description,
    401,
    basicAttempted ? { "WWW-Authenticate": 'Basic realm="oauth"' } : {}
  );
}

/** Decode an Authorization: Basic header (RFC 6749 §2.3.1 form-encoding). */
function parseBasicAuth(
  header: string | null
): { clientId: string; clientSecret: string } | null {
  const match = header?.match(/^Basic\s+(.+)$/i);
  if (!match) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(match[1].trim(), "base64").toString("utf8");
  } catch {
    return null;
  }
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  const unescape = (value: string) => {
    try {
      return decodeURIComponent(value.replace(/\+/g, "%20"));
    } catch {
      return value;
    }
  };
  return {
    clientId: unescape(decoded.slice(0, colon)),
    clientSecret: unescape(decoded.slice(colon + 1)),
  };
}

async function authenticateClient(
  req: Request,
  params: Record<string, string>
): Promise<ClientAuth> {
  const basicAttempted = /^Basic\s+/i.test(req.headers.get("authorization") ?? "");
  const basic = parseBasicAuth(req.headers.get("authorization"));
  if (basicAttempted && !basic) {
    return { ok: false, response: invalidClient("Malformed Basic credentials", true) };
  }
  const clientId = basic?.clientId ?? params.client_id;
  if (!clientId) {
    return { ok: false, response: invalidClient("client_id is required", basicAttempted) };
  }
  if (basic && params.client_id && params.client_id !== basic.clientId) {
    return {
      ok: false,
      response: invalidClient("client_id does not match the Basic credentials", true),
    };
  }
  const client = await prisma.mcpOAuthClient.findUnique({
    where: { clientId },
    select: {
      clientId: true,
      clientSecretHash: true,
      name: true,
      grantTypes: true,
      tokenEndpointAuthMethod: true,
    },
  });
  if (!client) {
    return { ok: false, response: invalidClient("Unknown client", basicAttempted) };
  }
  if (client.tokenEndpointAuthMethod !== "none") {
    // Confidential client: a secret must arrive (Basic header or form field)
    // and match the stored hash, compared in constant time.
    const presented = basic?.clientSecret ?? params.client_secret;
    if (
      !presented ||
      !client.clientSecretHash ||
      !timingSafeEqualString(hashOAuthValue(presented), client.clientSecretHash)
    ) {
      return {
        ok: false,
        response: invalidClient("Client authentication failed", basicAttempted),
      };
    }
  }
  return { ok: true, client };
}

/** Narrow `granted` by an optional requested scope; null = not a valid narrowing. */
function narrowScopes(
  granted: McpScope[],
  requested: string | undefined
): McpScope[] | null {
  if (requested === undefined) return granted;
  const parsed = parseOAuthScopes(requested);
  if (parsed === null) return null;
  if (parsed.length === 0) return granted;
  return parsed.every((s) => granted.includes(s)) ? parsed : null;
}

interface Grant {
  businessId: string;
  userId: string;
  scopes: McpScope[];
  branchIds: string[];
}

/** Mint the access + refresh pair for a grant. Runs inside the caller's transaction. */
async function issueTokens(tx: Tx, client: Client, grant: Grant) {
  const access = generateMcpToken();
  await tx.mcpToken.create({
    data: {
      businessId: grant.businessId,
      name: `OAuth: ${client.name}`.slice(0, 200),
      tokenHash: access.tokenHash,
      scopes: grant.scopes,
      branchIds: grant.branchIds,
      createdById: grant.userId,
      expiresAt: new Date(Date.now() + OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000),
    },
  });
  const refreshToken = generateOAuthRefreshToken();
  await tx.mcpOAuthRefresh.create({
    data: {
      tokenHash: hashOAuthValue(refreshToken),
      clientId: client.clientId,
      businessId: grant.businessId,
      userId: grant.userId,
      scopes: grant.scopes,
      branchIds: grant.branchIds,
      expiresAt: new Date(Date.now() + OAUTH_REFRESH_TOKEN_TTL_SECONDS * 1000),
    },
  });
  return { accessToken: access.token, refreshToken };
}

function tokenResponse(issued: { accessToken: string; refreshToken: string }, scopes: McpScope[]) {
  return oauthJson({
    access_token: issued.accessToken,
    token_type: "Bearer",
    expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: issued.refreshToken,
    scope: scopes.join(" "),
  });
}

export async function POST(req: Request) {
  const params = await readOAuthParams(req);

  const auth = await authenticateClient(req, params);
  if (!auth.ok) return auth.response;
  const { client } = auth;

  const grantType = params.grant_type;
  if (!grantType) {
    return oauthError("invalid_request", "grant_type is required");
  }
  if (grantType !== "authorization_code" && grantType !== "refresh_token") {
    return oauthError(
      "unsupported_grant_type",
      `grant_type "${grantType}" is not supported`
    );
  }
  if (!parseOAuthStringArray(client.grantTypes).includes(grantType)) {
    return oauthError(
      "unauthorized_client",
      `This client is not registered for the ${grantType} grant`
    );
  }
  if (params.resource !== undefined) {
    const expected = `${requestOrigin(req)}/api/mcp`;
    if (params.resource.replace(/\/+$/, "") !== expected) {
      return oauthError("invalid_target", `resource must be ${expected}`);
    }
  }

  if (grantType === "authorization_code") {
    const { code, redirect_uri: redirectUri, code_verifier: codeVerifier } = params;
    if (!code || !redirectUri || !codeVerifier) {
      return oauthError(
        "invalid_request",
        "code, redirect_uri and code_verifier are required"
      );
    }
    const row = await prisma.mcpOAuthCode.findUnique({
      where: { codeHash: hashOAuthValue(code) },
    });
    if (
      !row ||
      row.usedAt ||
      row.expiresAt.getTime() <= Date.now() ||
      row.clientId !== client.clientId ||
      row.redirectUri !== redirectUri ||
      !verifyPkce(codeVerifier, row.codeChallenge)
    ) {
      return oauthError(
        "invalid_grant",
        "The authorization code is invalid, expired, already used, or does not match this client, redirect_uri or PKCE verifier"
      );
    }
    const scopes = narrowScopes(parseScopes(row.scopes), params.scope);
    if (scopes === null) {
      return oauthError("invalid_scope", "scope exceeds the granted scopes");
    }
    const grant: Grant = {
      businessId: row.businessId,
      userId: row.userId,
      scopes,
      branchIds: parseBranchIds(row.branchIds),
    };
    // Single use, atomically: only the redemption that stamps usedAt mints tokens.
    const issued = await prisma.$transaction(async (tx: Tx) => {
      const claimed = await tx.mcpOAuthCode.updateMany({
        where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) return null;
      return issueTokens(tx, client, grant);
    });
    if (!issued) {
      return oauthError("invalid_grant", "The authorization code has already been used");
    }
    return tokenResponse(issued, scopes);
  }

  // grant_type === "refresh_token": rotate — the presented token dies as its
  // replacement is issued, so a replayed refresh token is worthless.
  const presented = params.refresh_token;
  if (!presented) {
    return oauthError("invalid_request", "refresh_token is required");
  }
  const row = await prisma.mcpOAuthRefresh.findUnique({
    where: { tokenHash: hashOAuthValue(presented) },
  });
  if (
    !row ||
    row.revokedAt ||
    row.expiresAt.getTime() <= Date.now() ||
    row.clientId !== client.clientId
  ) {
    return oauthError(
      "invalid_grant",
      "The refresh token is invalid, expired, revoked, or belongs to another client"
    );
  }
  const scopes = narrowScopes(parseScopes(row.scopes), params.scope);
  if (scopes === null) {
    return oauthError("invalid_scope", "scope exceeds the granted scopes");
  }
  const grant: Grant = {
    businessId: row.businessId,
    userId: row.userId,
    scopes,
    branchIds: parseBranchIds(row.branchIds),
  };
  const issued = await prisma.$transaction(async (tx: Tx) => {
    const claimed = await tx.mcpOAuthRefresh.updateMany({
      where: { id: row.id, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 0) return null;
    return issueTokens(tx, client, grant);
  });
  if (!issued) {
    return oauthError("invalid_grant", "The refresh token has already been used");
  }
  return tokenResponse(issued, scopes);
}

export async function OPTIONS() {
  return oauthCorsPreflight();
}
