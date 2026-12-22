import { ApiError, withAuth } from "@/lib/api";
import type { Permission } from "@/lib/permissions";
import { isPro } from "@/lib/plan";
import { prisma } from "@/lib/prisma";
import { canAccessBranch, type AuthUser } from "@/lib/auth";

export function reportBranchIds(user: AuthUser, branchId: string | null) {
  if (!branchId) return user.allBranches ? undefined : user.branchIds;
  if (!canAccessBranch(user, branchId)) throw new ApiError(403, "No access to this branch");
  return [branchId];
}

export function withReportAccess(permission: Permission, handler: Parameters<typeof withAuth>[1]) {
  return withAuth(permission, async (context) => {
    const business = await prisma.business.findUnique({
      where: { id: context.user.businessId }, select: { proUntil: true },
    });
    if (!isPro(business?.proUntil)) throw new ApiError(403, "Reports require Basic Plan");
    return handler(context);
  });
}
