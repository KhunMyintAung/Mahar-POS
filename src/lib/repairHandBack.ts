/** Whether a repair voucher scanned at the POS can be handed back (ယူပြီး) at once,
 *  with no extra tap. Only a finished job with its charge already set is collected
 *  automatically; anything else opens the window for the cashier to finish by hand,
 *  so a scan never invents a price or takes money into the wrong wallet. */

export interface AutoCollectJob {
  status: string;
  /** Minor units, as the API sends them. */
  finalCost: string;
  paidAmount: string;
}

export type AutoCollectBlock =
  | "already-delivered"
  | "cancelled"
  | "not-finished"
  | "no-charge"
  | "no-permission"
  | "no-wallet";

export function autoCollectBlock(
  job: AutoCollectJob,
  opts: { canHandBack: boolean; recordOnly: boolean; walletId: string },
): AutoCollectBlock | null {
  if (job.status === "DELIVERED") return "already-delivered";
  if (job.status === "CANCELLED") return "cancelled";
  if (job.status !== "DONE" && job.status !== "CANNOT_REPAIR") return "not-finished";
  const finalCost = Number(job.finalCost) || 0;
  if (finalCost <= 0 && job.status !== "CANNOT_REPAIR") return "no-charge";
  if (!opts.canHandBack) return "no-permission";
  const balance = Math.max(0, finalCost - (Number(job.paidAmount) || 0));
  if (balance > 0 && !opts.recordOnly && !opts.walletId) return "no-wallet";
  return null;
}
