import { withAuth, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { canSeeCost } from "@/lib/permissions";
import { loadItemHistory } from "@/services/itemHistoryService";

/** One item's stock ledger and its purchase prices, for the Item Detail page. */
export const GET = withAuth("item.view", async ({ user, params }) => {
  const history = await loadItemHistory(prisma, {
    businessId: user.businessId,
    itemId: params.id,
    branchIds: user.allBranches ? undefined : user.branchIds,
    seeCost: canSeeCost(user.permissions),
  });
  return json(history);
});
