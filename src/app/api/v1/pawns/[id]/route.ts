import { z } from "zod";
import { json, parseBody, withAuth } from "@/lib/api";
import { addDays, isValidBusinessDate } from "@/lib/dates";
import { changePawn, editPawn } from "@/services/pawnService";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";
import { clientRefSchema } from "@/lib/idempotency";

const reason = z.string().trim().min(1).max(500);
const walletId = z.string().trim().min(1);
const quotedDeadline = z.string().refine((date) => isValidBusinessDate(date) && addDays(date, 0) === date, "Enter a valid date");
const quotedInterest = z.string().regex(/^\d{1,19}$/);
const quotedVersion = z.number().int().nonnegative();
const action = z.discriminatedUnion("action", [
  z.object({ clientRef: clientRefSchema, action: z.literal("REDEEM"), walletId, quotedInterest, quotedDeadline: quotedDeadline.optional(), quotedVersion: quotedVersion.optional(),
    interestAmount: z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/).optional(), interestNote: z.string().trim().max(500).optional() }),
  z.object({ clientRef: clientRefSchema, action: z.literal("RENEW_PAID"), walletId: walletId.optional(), quotedInterest, quotedDeadline, quotedVersion: quotedVersion.optional() }),
  z.object({ clientRef: clientRefSchema, action: z.literal("RENEW_UNPAID"), quotedInterest, quotedDeadline, quotedVersion: quotedVersion.optional() }),
  z.object({ clientRef: clientRefSchema, action: z.literal("FORFEIT"), reason, walletId: walletId.optional(), quotedVersion: quotedVersion.optional() }),
  z.object({ clientRef: clientRefSchema, action: z.literal("PAY_INTEREST"), walletId, amount: z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/), quotedVersion }),
  z.object({ clientRef: clientRefSchema, action: z.literal("TOP_UP"), amount: z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/),
    payouts: z.array(z.object({ walletId, amount: z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/) })).min(1).max(2), quotedVersion }),
  z.object({ action: z.literal("EDIT"), quotedVersion,
    customerName: z.string().trim().min(1).max(120).optional(),
    customerPhone: z.string().trim().max(40).optional(),
    itemName: z.string().trim().min(1).max(140).optional(),
    serial: z.string().trim().max(80).optional(),
    condition: z.string().trim().min(1).max(1500).optional(),
    marketValue: z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/).optional(),
    dueDate: quotedDeadline.optional() }),
]);

export const PATCH = withAuth("pawn.manage", async ({ req, user, params }) => {
  await requireEnabledPawnTerms(user.businessId);
  const body = await parseBody(req, action);
  if (body.action === "EDIT") return json({ updated: true, pawn: await editPawn(user, params.id, body) });
  const { transaction, ...pawn } = await changePawn(user, params.id, body);
  return json({ updated: true, pawn, transaction });
});
