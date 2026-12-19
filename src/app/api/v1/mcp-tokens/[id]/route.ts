import { withAuth, json, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { publicMcpToken } from "@/lib/mcp/auth";

/** Revoke an MCP token: it stops authenticating at once and can never be un-revoked.
 *  The row stays so the settings list still shows what existed. */
export const DELETE = withAuth("settings.manage", async ({ user, params }) => {
  const existing = await prisma.mcpToken.findFirst({
    where: { id: params.id, businessId: user.businessId },
  });
  if (!existing) throw new ApiError(404, "Token not found");
  if (existing.revokedAt) return json(publicMcpToken(existing));
  const revoked = await prisma.$transaction(async (tx) => {
    const row = await tx.mcpToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "DELETE", module: "settings", resourceType: "McpToken", resourceId: row.id,
      before: { name: existing.name },
      reason: "MCP token revoked",
    });
    return row;
  });
  return json(publicMcpToken(revoked));
});
