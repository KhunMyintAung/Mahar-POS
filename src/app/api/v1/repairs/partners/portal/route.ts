import { z } from "zod";
import { ApiError, json, parseBody, withAuth } from "@/lib/api";
import { portalIdSchema } from "@/lib/partnerPortal";
import { portalToken, readPortal, requirePartnerShops, type PortalRecord } from "@/services/partnerPortalService";
import { changePartnerLink, readPartnerWorkspace, requirePartnerBranch } from "@/services/partnerWorkspaceService";

const operation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), partner: z.string().min(1).max(160), revision: z.number().int().nonnegative() }),
  z.object({ action: z.literal("sync"), id: portalIdSchema }),
  z.object({ action: z.literal("revoke"), id: portalIdSchema, revision: z.number().int().nonnegative() }),
]);

export const POST = withAuth("repair.update", async ({ req, user }) => {
  await requirePartnerShops(user.businessId);
  const branchId = req.nextUrl.searchParams.get("branchId") ?? "";
  await requirePartnerBranch(user, branchId);
  const body = await parseBody(req, operation);
  if (body.action !== "sync") return json(await changePartnerLink(user, branchId, body));
  const workspace = await readPartnerWorkspace(user.businessId, branchId);
  const row = await readPortal(body.id, user.businessId);
  if (!row || !workspace.partners.some(({ portalId }) => portalId === body.id)) throw new ApiError(404, "Partner link not found");
  const record = JSON.parse(row.value) as PortalRecord;
  if (record.branchId !== branchId) throw new ApiError(404, "Partner link not found");
  return json({ id: body.id, token: portalToken(body.id), requests: record.requests, decisions: record.decisions, comments: record.comments ?? [] });
});
