import { z } from "zod";
import type { PortalRow, PortalReceipt } from "./partnerPortal";
import { toMinor } from "./money";

export const PARTNER_WORKSPACE_PREFIX = "partner_workspace_";
export const PARTNER_REPAIR_PAYMENT = "PARTNER_REPAIR_PAYMENT";
const text = z.string().max(1000);
const id = z.string().min(1).max(160);
const at = z.iso.datetime({ offset: true });
const price = z.string().regex(/^\d{1,13}(\.\d{1,2})?$/).or(z.literal(""));
const stage = z.enum(["REQUESTED", "CHECKING", "WAITING", "APPROVED", "READY_TO_START", "IN_PROGRESS", "DONE", "CANNOT_REPAIR", "DECLINED"]);

export const partnerWorkspaceInput = z.object({
  revision: z.number().int().nonnegative(),
  partners: z.array(z.object({ name: id, contact: text, portalId: z.uuid().optional() })).max(500),
  jobs: z.array(z.object({
    no: id, shop: id, model: id, owner: z.string().max(160), request: text.optional(), notes: text.optional(), status: stage,
    work: z.array(z.object({ id, name: text })).max(100),
    parts: z.array(z.object({ id, name: text, amount: text, pending: z.boolean().optional(), synthetic: z.boolean().optional(), itemId: id.optional() })).max(100),
    quote: price, customerPrice: price.optional(), approvalRequired: z.boolean(), receivedAt: at, deliveredAt: at.optional(),
    receipt: id.optional(), paidNote: text.optional(), returnOf: id.optional(), quoteRequestedAt: at.optional(), deletedAt: at.optional(),
    approval: z.object({ method: z.enum(["PARTNER", "PHONE", "MESSAGE", "OTHER"]), contact: text, note: text, at }).optional(),
    technician: z.object({ id, name: text }).optional(),
    portalRequestId: z.uuid().optional(),
    partnerComments: z.array(z.object({ id: z.uuid(), no: id, text, at })).max(5000).optional(),
  })).max(10000),
});

export const partnerSettlementInput = z.object({
  requestId: z.uuid(), revision: z.number().int().nonnegative(), walletId: id, shop: id,
  jobs: z.array(id).min(1).max(2000).refine((jobs) => new Set(jobs).size === jobs.length),
});

export type PartnerWorkspaceInput = z.infer<typeof partnerWorkspaceInput>;
export type PartnerWorkspaceJob = PartnerWorkspaceInput["jobs"][number];
export type PartnerSettlementInput = z.infer<typeof partnerSettlementInput>;
export type PartnerSettlementRecord = {
  id: string; requestId: string; ledgerId: string; shop: string; walletId: string; wallet: string; amount: string; paidAt: string;
  lines: { no: string; owner: string; model: string; repair: string; amount: string; receivedAt: string; deliveredAt: string }[];
};
export type PartnerWorkspace = PartnerWorkspaceInput & { receipts: PartnerSettlementRecord[] };

export const partnerStatusLabels = {
  REQUESTED: "စစ်ဆေးရန်", CHECKING: "ပြန်စစ်ရန်", WAITING: "အတည်ပြုရန်", APPROVED: "အတည်ပြုပြီး",
  READY_TO_START: "ပြင်ရန်", IN_PROGRESS: "ပြင်ဆင်နေဆဲ", DONE: "ပြင်ပြီး", CANNOT_REPAIR: "ပြင်မရ", DECLINED: "အတည်မပြု",
} as const;

/** Sheet-workflow state for one job: collected = handed back, payment = settled or still due. */
export function partnerJobPayment(job: PartnerWorkspaceJob): "paid" | "due" | "none" {
  if (job.receipt || job.paidNote) return "paid";
  return job.status === "DONE" && job.deliveredAt && job.quote && toMinor(job.quote) > 0n ? "due" : "none";
}

export type PartnerSheetFilter = "all" | "repair" | "doneWaitingPickup" | "collectedUnpaid" | "paid";

export function partnerSheetFilter(job: PartnerWorkspaceJob, filter: PartnerSheetFilter): boolean {
  switch (filter) {
    case "repair": return !job.deliveredAt && !["DONE", "CANNOT_REPAIR", "DECLINED"].includes(job.status);
    case "doneWaitingPickup": return job.status === "DONE" && !job.deliveredAt;
    case "collectedUnpaid": return partnerJobPayment(job) === "due";
    case "paid": return partnerJobPayment(job) === "paid";
    default: return true;
  }
}

export function partnerSheetTotals(jobs: PartnerWorkspaceJob[]) {
  const live = jobs.filter((job) => !job.deletedAt);
  const due = live.filter((job) => partnerJobPayment(job) === "due");
  return {
    dueCount: due.length,
    dueAmount: due.reduce((sum, job) => sum + toMinor(job.quote || "0"), 0n),
    waitingPickup: live.filter((job) => partnerSheetFilter(job, "doneWaitingPickup")).length,
    inRepair: live.filter((job) => partnerSheetFilter(job, "repair")).length,
  };
}

export function portalQuoteVersion(job: PartnerWorkspaceJob) {
  return job.status === "WAITING" && job.quote ? `${job.quoteRequestedAt ?? job.receivedAt}:${toMinor(job.quote)}` : undefined;
}

export function partnerPortalRows(jobs: PartnerWorkspaceJob[], partner: string): PortalRow[] {
  return jobs.filter((job) => job.shop === partner && !job.deletedAt).map((job) => {
    const showsQuote = job.status !== "REQUESTED" && job.status !== "CHECKING";
    const fee = showsQuote && job.quote ? toMinor(job.quote) : undefined;
    return {
      no: job.no, requestId: job.portalRequestId, model: job.model, owner: job.owner,
      work: (showsQuote ? job.work.map(({ name }) => name).join(" · ") : "").slice(0, 1000) || (job.request ?? "").slice(0, 1000),
      status: partnerStatusLabels[job.status], stage: job.status,
      fee: fee === undefined ? undefined : job.status === "CANNOT_REPAIR" || job.status === "DECLINED" ? "0" : fee.toString(),
      due: job.status === "DONE" && job.deliveredAt && !job.receipt && !job.paidNote && fee !== undefined && fee > 0n ? fee.toString() : undefined,
      quoteVersion: portalQuoteVersion(job), receivedAt: new Date(job.receivedAt).toISOString(), deliveredAt: job.deliveredAt,
    };
  });
}

export function partnerPortalReceipts(workspace: PartnerWorkspace, partner: string): PortalReceipt[] {
  return workspace.receipts.filter(({ shop }) => shop === partner).map(({ id, paidAt, lines }) => ({ id, paidAt, lines }));
}

export function partnerSettlementLines(jobs: PartnerWorkspaceJob[], shop: string, numbers: string[]) {
  const byNumber = new Map(jobs.map((job) => [job.no, job]));
  const lines: PartnerSettlementRecord["lines"] = [];
  for (const no of numbers) {
    const job = byNumber.get(no);
    if (!job || job.shop !== shop || job.receipt || job.paidNote || job.deletedAt || job.status !== "DONE" || !job.deliveredAt || !job.quote) return null;
    const amount = toMinor(job.quote);
    if (amount <= 0n) return null;
    lines.push({
      no, owner: job.owner, model: job.model, amount: amount.toString(), receivedAt: job.receivedAt,
      deliveredAt: job.deliveredAt, repair: (job.request?.trim() || job.work.map((line) => line.name).join(" · ")).slice(0, 1000),
    });
  }
  return lines;
}
