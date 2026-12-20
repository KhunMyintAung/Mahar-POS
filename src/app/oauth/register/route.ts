import { prisma } from "@/lib/prisma";
import {
  OAUTH_GRANT_TYPES,
  OAUTH_TOKEN_ENDPOINT_AUTH_METHODS,
  generateOAuthClientId,
  generateOAuthClientSecret,
  hashOAuthValue,
  isValidRedirectUri,
  oauthCorsPreflight,
  oauthError,
  oauthJson,
  parseOAuthScopes,
  type OAuthTokenEndpointAuthMethod,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/**
 * RFC 7591 dynamic client registration for MCP clients. Open (no initial access
 * token): registering a client grants nothing by itself — a shop user with
 * settings.manage still has to approve the grant on the consent page.
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return oauthError(
      "invalid_client_metadata",
      "Request body must be a JSON object",
      400
    );
  }

  // redirect_uris: required, each one a URI we are willing to send codes to.
  const redirectUris = body.redirect_uris;
  if (
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    redirectUris.length > 10 ||
    !redirectUris.every((uri) => isValidRedirectUri(uri))
  ) {
    return oauthError(
      "invalid_redirect_uri",
      "redirect_uris must be a non-empty array of https URIs (http only on localhost), or private-use custom-scheme URIs, without fragments or userinfo",
      400
    );
  }
  const uniqueRedirectUris = [...new Set(redirectUris as string[])];

  // grant_types: only the two we implement; refresh_token needs authorization_code.
  let grantTypes: string[] = [...OAUTH_GRANT_TYPES];
  if (body.grant_types !== undefined) {
    if (
      !Array.isArray(body.grant_types) ||
      body.grant_types.length === 0 ||
      !body.grant_types.every(
        (g) => typeof g === "string" && (OAUTH_GRANT_TYPES as readonly string[]).includes(g)
      )
    ) {
      return oauthError(
        "invalid_client_metadata",
        `grant_types must be a subset of: ${OAUTH_GRANT_TYPES.join(", ")}`,
        400
      );
    }
    grantTypes = [...new Set(body.grant_types as string[])];
    if (grantTypes.includes("refresh_token") && !grantTypes.includes("authorization_code")) {
      return oauthError(
        "invalid_client_metadata",
        "grant_types with refresh_token must also include authorization_code",
        400
      );
    }
  }

  // response_types: only "code" (OAuth 2.1 has no implicit flow).
  let responseTypes: string[] = ["code"];
  if (body.response_types !== undefined) {
    if (
      !Array.isArray(body.response_types) ||
      body.response_types.length === 0 ||
      !body.response_types.every((r) => r === "code")
    ) {
      return oauthError(
        "invalid_client_metadata",
        'response_types must be ["code"]',
        400
      );
    }
    responseTypes = ["code"];
  }

  // token_endpoint_auth_method: RFC 7591 default is client_secret_basic;
  // public clients (the usual MCP case) send "none" and rely on PKCE.
  let authMethod: OAuthTokenEndpointAuthMethod = "client_secret_basic";
  if (body.token_endpoint_auth_method !== undefined) {
    if (
      typeof body.token_endpoint_auth_method !== "string" ||
      !(OAUTH_TOKEN_ENDPOINT_AUTH_METHODS as readonly string[]).includes(
        body.token_endpoint_auth_method
      )
    ) {
      return oauthError(
        "invalid_client_metadata",
        `token_endpoint_auth_method must be one of: ${OAUTH_TOKEN_ENDPOINT_AUTH_METHODS.join(", ")}`,
        400
      );
    }
    authMethod = body.token_endpoint_auth_method as OAuthTokenEndpointAuthMethod;
  }

  // scope, when sent, must name MCP scopes. It is not stored: the scopes a
  // grant actually gets are chosen on the consent page.
  let scope: string | undefined;
  if (body.scope !== undefined) {
    if (typeof body.scope !== "string" || parseOAuthScopes(body.scope) === null) {
      return oauthError(
        "invalid_client_metadata",
        "scope must be a space-separated subset of the MCP scopes",
        400
      );
    }
    scope = body.scope;
  }

  const rawName = typeof body.client_name === "string" ? body.client_name.trim() : "";
  const name = (rawName || "MCP client").slice(0, 200);

  const clientId = generateOAuthClientId();
  const clientSecret =
    authMethod === "none" ? null : generateOAuthClientSecret();

  const client = await prisma.mcpOAuthClient.create({
    data: {
      clientId,
      clientSecretHash: clientSecret ? hashOAuthValue(clientSecret) : null,
      name,
      redirectUris: uniqueRedirectUris,
      grantTypes,
      tokenEndpointAuthMethod: authMethod,
    },
  });

  return oauthJson(
    {
      client_id: client.clientId,
      ...(clientSecret
        ? { client_secret: clientSecret, client_secret_expires_at: 0 }
        : {}),
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      client_name: client.name,
      redirect_uris: uniqueRedirectUris,
      grant_types: grantTypes,
      response_types: responseTypes,
      token_endpoint_auth_method: authMethod,
      ...(scope !== undefined ? { scope } : {}),
    },
    201
  );
}

export async function OPTIONS() {
  return oauthCorsPreflight();
}
