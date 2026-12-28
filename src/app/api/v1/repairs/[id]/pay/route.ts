import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { payRepairBalance } from "@/services/repairService";
import { loadRepairFlow } from "@/services/repairProfitService";
import { normalizeCostItems } from "@/lib/repairCostItems";
import { notifyAuditFeed, repairStatusNotice } from "@/lib/telegramNotify";
import { isDuplicateOp, offlineAt, offlineOpSchema, priorOp, recordOp } from "@/lib/offlineOp";
import { takeRepairParts } from "@/services/repairPartsService";
import { clientRefSchema, isDuplicateAttempt, priorAttempt, recordAttempt } from "@/lib/idempotency";

/** Mark as paid: collect whatever is left of the charge into a wallet. */

const costItem = z.object({
  id: z.string().trim().max(40).optional(),
  name: z.string().trim().min(1).max(120),
  amount: z.string().regex(/^\d+(\.\d+)?$/),
});

const schema = z.object({
  finalCost: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  /** What the repair cost the shop (parts…), so its profit shows. Kept for a client that
   *  still sends one number. A list, when sent, is the whole cost and replaces that number. */
  partsCost: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  costItems: z.array(costItem).max(40).optional(),
  /** Parts picked from stock in the form. Their stock goes out only now, with the payment. */
  parts: z.array(z.object({ itemId: z.string().min(1), quantity: z.number().int().min(1).max(99) })).max(40).optional(),
  walletId: z.string().optional(),
  offline: offlineOpSchema.optional(),
  clientRef: clientRefSchema,
});

export const POST = withAuth("repair.update", async ({ req, user, params }) => {
  // Taking money goes into a wallet; a technician, who cannot see wallets, cannot take it.
  const recordOnly = (await loadRepairFlow(user.businessId)).money === "record";
  if (!user.permissions.includes("wallet.view") && !recordOnly) throw new ApiError(403, "You don't have permission for that.");
  const body = await parseBody(req, schema);
  if (body.parts?.length && !user.permissions.includes("stock.adjust")) throw new ApiError(403, "You don't have permission for that.");
  const sameJob = () => prisma.repairJob.findFirst({ where: { id: params.id, businessId: user.businessId } });
  if (await priorOp(user.businessId, body.offline)) return json(await sameJob());
  if (await priorAttempt("repair.pay", user.businessId, body.clientRef)) return json({ ...(await sameJob()), duplicate: true });
  const at = body.offline ? offlineAt(body.offline) : undefined;
  const before = await prisma.repairJob.findFirst({ where: { id: params.id, businessId: user.businessId }, select: { status: true, paidAmount: true } });
  let job;
  try {
    job = await prisma.$transaction(async (tx) => {
      // Same transaction: if the payment fails, no part leaves the stock, and the other way round.
      if (body.parts?.length) await takeRepairParts(tx, { businessId: user.businessId, userId: user.id, jobId: params.id, parts: body.parts });
      const paid = await payRepairBalance(tx, {
      businessId: user.businessId,
      userId: user.id,
      jobId: params.id,
      finalCost: body.finalCost === undefined ? undefined : toMinor(body.finalCost),
      partsCost: body.partsCost === undefined ? undefined : toMinor(body.partsCost),
      costItems: body.costItems === undefined ? undefined : normalizeCostItems(body.costItems),
      walletId: recordOnly ? undefined : body.walletId,
      at,
      });
      await recordOp(tx, user.businessId, "repair.pay", body.offline, paid.id);
      await recordAttempt(tx, "repair.pay", user.businessId, body.clientRef, paid.id);
      return paid;
    });
  } catch (error) {
    if (body.offline && isDuplicateOp(error)) return json(await sameJob());
    if (body.clientRef && isDuplicateAttempt(error)) return json({ ...(await sameJob()), duplicate: true });
    throw error;
  }
  if (before && job.paidAmount !== before.paidAmount) {
    notifyAuditFeed(user.businessId, repairStatusNotice({
      ...job, from: before.status, to: job.status, paidNow: job.paidAmount - before.paidAmount, createdByName: user.name,
    }), undefined, user.id, { perm: "repair.view", url: "/repairs" });
  }
  return json(job);
});
