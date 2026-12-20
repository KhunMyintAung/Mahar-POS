import {
  oauthCorsPreflight,
  oauthJson,
  protectedResourceMetadata,
  requestOrigin,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/**
 * RFC 9728 path-inserted form: metadata for the resource at /api/mcp lives at
 * /.well-known/oauth-protected-resource/api/mcp. Same document as the root form.
 */
export async function GET(req: Request) {
  return oauthJson(protectedResourceMetadata(requestOrigin(req)), 200, {
    "Cache-Control": "public, max-age=3600",
  });
}

export async function OPTIONS() {
  return oauthCorsPreflight();
}
