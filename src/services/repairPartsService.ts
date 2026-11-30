import { Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { moveStock } from "@/services/stockService";
import { trackedItemIds } from "@/services/serialService";

/** Spare parts picked in the Mark as paid form. Picking only puts them on the form; their
 *  stock goes out here, in the same transaction as the payment, so a part picked by mistake
 *  can be voided (taken off the form) without ever touching the stock. The cost lines come
 *  from the form's list, so nothing is appended to the job's costs here. */
export interface RepairPart { itemId: string; quantity: number }

export async function takeRepairParts(
  tx: Tx,
  opts: { businessId: string; userId: string; jobId: string; parts: readonly RepairPart[] },
) {
  const merged = new Map<string, number>();
  for (const p of opts.parts) merged.set(p.itemId, (merged.get(p.itemId) ?? 0) + p.quantity);
  if (merged.size === 0) return [];

  const job = await tx.repairJob.findFirst({ where: { id: opts.jobId, businessId: opts.businessId, deletedAt: null } });
  if (!job) throw new ApiError(404, "Repair job not found");
  if (job.status === "DELIVERED" || job.status === "CANCELLED") {
    throw new ApiError(422, `${job.jobNo} is closed; parts can no longer be added to it`);
  }
  const tracked = await trackedItemIds(tx, opts.businessId, [...merged.keys()]);
  const forJob = [job.customerName?.trim(), job.problem?.trim()].filter(Boolean).join(" · ");
  const notes = `Used for repair — for ${job.jobNo}${forJob ? ` (${forJob})` : ""}`;

  const taken: { itemId: string; name: string; quantity: number; qtyAfter: number }[] = [];
  for (const [itemId, quantity] of merged) {
    // Phones go out with their IMEI from the Items page; the picker offers counted parts only.
    if (tracked.has(itemId)) throw new ApiError(422, "A phone with an IMEI cannot be used as a repair part here");
    const r = await moveStock(tx, {
      businessId: opts.businessId,
      itemId,
      branchId: job.branchId,
      type: "REPAIR_USE",
      quantity: -quantity,
      notes,
      refType: "REPAIR",
      refId: job.id,
      createdById: opts.userId,
    });
    taken.push({ itemId, name: r.item.name, quantity, qtyAfter: r.qtyAfter });
    await audit(tx, {
      businessId: opts.businessId, userId: opts.userId, branchId: job.branchId,
      action: "ADJUST", module: "stock", resourceType: "Item", resourceId: itemId,
      reason: notes, after: { reasonType: "REPAIR_USE", quantity: -quantity, qtyAfter: r.qtyAfter, repairJob: job.jobNo },
    });
  }
  return taken;
}
