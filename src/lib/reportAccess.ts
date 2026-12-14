import { ApiError, withAuth } from "@/lib/api";
import type { Permission } from "@/lib/permissions";
import { isPro } from "@/lib/plan";
import { prisma } from "@/lib/prisma";

export function withReportAccess(permission: Permission, handler: Parameters<typeof withAuth>[1]) {
  return withAuth(permission, async (context) => {
    const business = await prisma.business.findUnique({
      where: { id: context.user.businessId }, select: { proUntil: true },
    });
    if (!isPro(business?.proUntil)) throw new ApiError(403, "Reports require Pro");
    return handler(context);
  });
}
