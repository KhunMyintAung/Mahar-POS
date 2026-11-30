import { z } from "zod";
import { withAuth, json, parseBody } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { removePurchaseExpense } from "@/services/incomeExpenseService";

const schema = z.object({ reason: z.string().trim().min(3, "A reason is required") });

/** "Add to expense" pressed by mistake: void that expense record. No money moves (the
 *  purchase paid the supplier); the purchase and its stock are not touched. */
export const POST = withAuth("purchase.cancel", async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  const result = await prisma.$transaction((tx) =>
    removePurchaseExpense(tx, { businessId: user.businessId, userId: user.id, purchaseId: params.id, reason: body.reason })
  );
  return json(result);
});
