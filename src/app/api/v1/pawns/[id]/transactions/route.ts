import { json, pagination, withAuth } from "@/lib/api";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";
import { listPawnTransactions } from "@/services/pawnTransactionService";

export const GET = withAuth("pawn.manage", async ({ req, user, params }) => {
  await requireEnabledPawnTerms(user.businessId);
  const { page, pageSize } = pagination(req);
  return json(await listPawnTransactions(user, params.id, page, pageSize));
});
