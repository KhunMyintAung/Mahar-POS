import { z } from "zod";
import { withAuth, json, parseBody } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { cancelSaleOrPurchase } from "@/services/posService";
import { captureServerEvent } from "@/lib/posthogServer";

const schema = z.object({ reason: z.string().min(3, "A reason is required") });

export const POST = withAuth("sale.cancel", async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  await prisma.$transaction(async (tx) =>
    cancelSaleOrPurchase(tx, "sale", {
      id: params.id, reason: body.reason, userId: user.id, businessId: user.businessId,
    })
  );
  captureServerEvent(req, user.id, "sale_cancelled", { business_id: user.businessId, sale_id: params.id });
  return json({ cancelled: true });
});
