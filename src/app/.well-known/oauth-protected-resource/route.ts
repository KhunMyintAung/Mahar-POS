import {
  oauthCorsPreflight,
  oauthJson,
  protectedResourceMetadata,
  requestOrigin,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/** RFC 9728: tells MCP clients where to get a token for /api/mcp. */
export async function GET(req: Request) {
  return oauthJson(protectedResourceMetadata(requestOrigin(req)), 200, {
    "Cache-Control": "public, max-age=3600",
  });
}

export async function OPTIONS() {
  return oauthCorsPreflight();
}
