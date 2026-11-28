import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { payRepairBalance } from "@/services/repairService";
import { normalizeCostItems } from "@/lib/repairCostItems";
import { notifyAuditFeed, repairStatusNotice } from "@/lib/telegramNotify";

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
  walletId: z.string().optional(),
});

export const POST = withAuth("repair.update", async ({ req, user, params }) => {
  // Taking money goes into a wallet; a technician, who cannot see wallets, cannot take it.
  if (!user.permissions.includes("wallet.view")) throw new ApiError(403, "You don't have permission for that.");
  const body = await parseBody(req, schema);
  const before = await prisma.repairJob.findFirst({ where: { id: params.id, businessId: user.businessId }, select: { status: true, paidAmount: true } });
  const job = await prisma.$transaction((tx) =>
    payRepairBalance(tx, {
      businessId: user.businessId,
      userId: user.id,
      jobId: params.id,
      finalCost: body.finalCost === undefined ? undefined : toMinor(body.finalCost),
      partsCost: body.partsCost === undefined ? undefined : toMinor(body.partsCost),
      costItems: body.costItems === undefined ? undefined : normalizeCostItems(body.costItems),
      walletId: body.walletId,
    })
  );
  if (before && job.paidAmount !== before.paidAmount) {
    notifyAuditFeed(user.businessId, repairStatusNotice({
      ...job, from: before.status, to: job.status, paidNow: job.paidAmount - before.paidAmount, createdByName: user.name,
    }), undefined, user.id);
  }
  return json(job);
});
