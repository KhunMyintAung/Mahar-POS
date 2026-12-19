import type { NextRequest } from "next/server";
import type { AuthUser } from "@/lib/auth";
import { ApiError, json, parseBody, withAuth } from "@/lib/api";
import { hasPermission } from "@/lib/permissions";
import { partnerSettlementInput, partnerWorkspaceInput } from "@/lib/partnerWorkspace";
import { requirePartnerShops } from "@/services/partnerPortalService";
import { readPartnerWorkspace, requirePartnerBranch, savePartnerWorkspace, settlePartnerRepairs } from "@/services/partnerWorkspaceService";

async function scope(req: NextRequest, user: AuthUser) {
  await requirePartnerShops(user.businessId);
  const branchId = req.nextUrl.searchParams.get("branchId") ?? "";
  await requirePartnerBranch(user, branchId);
  return branchId;
}

export const GET = withAuth("repair.view", async ({ req, user }) => {
  const branchId = await scope(req, user);
  const result = json(await readPartnerWorkspace(user.businessId, branchId));
  result.headers.set("Cache-Control", "private, no-store");
  return result;
});

export const PUT = withAuth("repair.update", async ({ req, user }) => {
  const branchId = await scope(req, user);
  return json(await savePartnerWorkspace(user, branchId, await parseBody(req, partnerWorkspaceInput)));
});

export const POST = withAuth("repair.update", async ({ req, user }) => {
  if (!hasPermission(user.permissions, "wallet.view") || !hasPermission(user.permissions, "income_expense.create")) {
    throw new ApiError(403, "No permission to record settlement");
  }
  const branchId = await scope(req, user);
  return json(await settlePartnerRepairs(user, branchId, await parseBody(req, partnerSettlementInput)));
});
