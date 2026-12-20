import {
  authorizationServerMetadata,
  oauthCorsPreflight,
  oauthJson,
  requestOrigin,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/** RFC 8414 authorization-server metadata for the MCP OAuth endpoints. */
export async function GET(req: Request) {
  return oauthJson(authorizationServerMetadata(requestOrigin(req)), 200, {
    "Cache-Control": "public, max-age=3600",
  });
}

export async function OPTIONS() {
  return oauthCorsPreflight();
}
