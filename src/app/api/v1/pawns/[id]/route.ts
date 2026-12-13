import { z } from "zod";
import { json, parseBody, withAuth } from "@/lib/api";
import { addDays, isValidBusinessDate } from "@/lib/dates";
import { changePawn } from "@/services/pawnService";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";

const reason = z.string().trim().min(1).max(500);
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("REDEEM"), walletId: z.string().trim().min(1), quotedInterest: z.string().regex(/^\d{1,15}$/) }),
  z.object({
    action: z.literal("EXTEND"), reason,
    until: z.string().refine((date) => isValidBusinessDate(date) && addDays(date, 0) === date, "Enter a valid date"),
  }),
  z.object({ action: z.literal("FORFEIT"), reason }),
]);

export const PATCH = withAuth("pawn.manage", async ({ req, user, params }) => {
  await requireEnabledPawnTerms(user.businessId);
  await changePawn(user, params.id, await parseBody(req, action));
  return json({ updated: true });
});
