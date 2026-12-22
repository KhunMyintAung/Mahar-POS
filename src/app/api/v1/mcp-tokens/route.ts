import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { generateMcpToken, publicMcpToken } from "@/lib/mcp/auth";
import { MCP_ALL_SCOPES } from "@/lib/mcp/types";
import { captureServerEvent } from "@/lib/posthogServer";

/** MCP tokens for AI assistants, managed in Settings (docs/MCP.md). The token itself is
 *  returned once, by POST; only its hash is stored, so GET can never show it again. */

export const GET = withAuth("settings.manage", async ({ user }) => {
  const tokens = await prisma.mcpToken.findMany({
    where: { businessId: user.businessId },
    orderBy: { createdAt: "desc" },
  });
  return json(tokens.map(publicMcpToken));
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(MCP_ALL_SCOPES)).min(1),
  /** Empty or omitted = every branch of the business. */
  branchIds: z.array(z.string().min(1)).max(100).optional(),
  expiresInDays: z.number().int().min(1).max(3650).nullish(),
});

export const POST = withAuth("settings.manage", async ({ req, user }) => {
  const body = await parseBody(req, createSchema);
  const scopes = [...new Set(body.scopes)];
  const branchIds = [...new Set(body.branchIds ?? [])];

  if (branchIds.length) {
    const branches = await prisma.branch.findMany({
      where: { businessId: user.businessId, id: { in: branchIds } },
      select: { id: true },
    });
    if (branches.length !== branchIds.length) {
      throw new ApiError(422, "One of those branches is not part of this business");
    }
  }
  // A token must not reach further than the person who created it: someone limited to
  // some branches cannot mint an all-branches (or other-branch) token.
  if (!user.allBranches) {
    if (!branchIds.length || branchIds.some((id) => !user.branchIds.includes(id))) {
      throw new ApiError(403, "You can only create tokens for your own branches");
    }
  }

  const { token, tokenHash } = generateMcpToken();
  const expiresAt = body.expiresInDays
    ? new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000)
    : null;
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.mcpToken.create({
      data: {
        businessId: user.businessId,
        name: body.name,
        tokenHash,
        scopes,
        branchIds,
        createdById: user.id,
        expiresAt,
      },
    });
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "CREATE", module: "settings", resourceType: "McpToken", resourceId: row.id,
      after: { name: row.name, scopes, branchIds, expiresAt: expiresAt?.toISOString() ?? null },
    });
    return row;
  });
  captureServerEvent(req, user.id, "mcp_token_created", {
    business_id: user.businessId,
    scopes,
    scope_count: scopes.length,
    all_branches: branchIds.length === 0,
    expires: Boolean(expiresAt),
  });
  // The one and only time the plaintext token leaves the server.
  return json({ ...publicMcpToken(created), token }, { status: 201 });
});
