import { prisma } from "@/lib/prisma";
import {
  hashOAuthValue,
  oauthCorsPreflight,
  oauthJson,
  readOAuthParams,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/**
 * RFC 7009 token revocation. Always 200 — whether the token existed or not is
 * not information a caller gets to probe. Access tokens ("mcp_…") revoke the
 * McpToken row; refresh tokens ("mcp_refresh_…") revoke the refresh row.
 */
export async function POST(req: Request) {
  const params = await readOAuthParams(req);
  const token = params.token;
  if (token) {
    const tokenHash = hashOAuthValue(token);
    if (token.startsWith("mcp_refresh_")) {
      await prisma.mcpOAuthRefresh.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } else if (token.startsWith("mcp_")) {
      await prisma.mcpToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
  }
  return oauthJson({}, 200);
}

export async function OPTIONS() {
  return oauthCorsPreflight();
}
