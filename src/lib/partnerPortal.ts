import { z } from "zod";
import { businessDateOf } from "./dates";

export const PARTNER_PORTAL_KEY_PREFIX = "partner_portal_";
export const MAX_PARTNER_INTAKE_BATCH = 25;
export const portalIdSchema = z.uuid();
const shortText = z.string().trim().min(1).max(160);
const note = z.string().trim().min(1).max(800);
const quoteVersion = z.string().max(100);
const minor = z.string().regex(/^\d{1,30}$/);
const portalStage = z.enum([
  "REQUESTED", "CHECKING", "WAITING", "APPROVED", "READY_TO_START", "IN_PROGRESS", "DONE", "CANNOT_REPAIR", "DECLINED",
]);

export function partnerShopSlug(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "shop";
}

export const portalRowSchema = z.object({
  no: shortText,
  requestId: portalIdSchema.optional(),
  model: shortText,
  owner: z.string().trim().max(160),
  work: z.string().trim().max(1000),
  status: shortText,
  stage: portalStage.optional(),
  fee: minor.optional(),
  due: minor.optional(),
  quoteVersion: quoteVersion.optional(),
  receivedAt: z.iso.datetime(),
  deliveredAt: z.iso.datetime().optional(),
});

const portalReceiptSchema = z.object({
  id: shortText,
  paidAt: z.iso.datetime(),
  lines: z.array(z.object({
    no: shortText, model: shortText, amount: minor, receivedAt: z.iso.datetime(), deliveredAt: z.iso.datetime().optional(),
    owner: z.string().max(160).optional(), repair: z.string().max(1000).optional(),
  })).min(1).max(2000),
});
const portalReceipts = z.array(portalReceiptSchema).max(2000).optional();

export const portalOperation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), partner: shortText, currency: z.string().regex(/^[A-Z]{3}$/), rows: z.array(portalRowSchema).max(2000), receipts: portalReceipts }),
  z.object({ action: z.literal("sync"), id: portalIdSchema, rows: z.array(portalRowSchema).max(2000), receipts: portalReceipts }),
  z.object({ action: z.literal("revoke"), id: portalIdSchema }),
]);

const portalIntakeSchema = z.object({
  requestId: portalIdSchema, model: shortText, owner: z.string().trim().max(160), issue: z.string().trim().max(800),
  customerPrice: minor.optional(), comment: note.optional(),
});
const intakeBatch = z.array(portalIntakeSchema.refine((item) => item.issue || item.comment, "Enter a fault or a comment")).min(1).max(MAX_PARTNER_INTAKE_BATCH)
  .refine((items) => new Set(items.map((item) => item.requestId)).size === items.length, "Each repair needs a distinct reference");

export const portalPublicOperation = z.discriminatedUnion("action", [
  portalIntakeSchema.extend({ action: z.literal("intake"), issue: note }),
  z.object({ action: z.literal("intake-batch"), items: intakeBatch }),
  z.object({ action: z.literal("decide"), no: shortText, quoteVersion, approved: z.boolean(), comment: note.optional() }),
  z.object({ action: z.literal("customer-price"), no: shortText, amount: minor.nullable() }),
  z.object({ action: z.literal("comment"), id: portalIdSchema, no: shortText, text: note }),
]);

export type PortalRow = z.infer<typeof portalRowSchema>;
export type PortalFilter = "active" | "repaired" | "collected" | "settled" | "all";
export type PortalReceipt = z.infer<typeof portalReceiptSchema>;
export type PortalIntake = z.infer<typeof portalIntakeSchema> & { at: string };
export type PortalDecision = { no: string; quoteVersion: string; approved: boolean; at: string };
export type PortalCustomerPrice = { no: string; amount: string | null };
export type PortalComment = { id: string; no: string; text: string; at: string };
export type PublicPartnerPortal = {
  partner: string; currency: string; rows: (PortalRow & { customerPrice?: string })[]; requests: PortalIntake[];
  receipts: PortalReceipt[]; amountDue: string;
  comments?: PortalComment[];
};
export type PortalSession = { id: string; token: string; requests: PortalIntake[]; decisions: PortalDecision[]; comments?: PortalComment[] };

export function portalIntakeComment(request: PortalIntake | undefined, no: string): PortalComment | undefined {
  return request?.comment ? { id: request.requestId, no, text: request.comment, at: request.at } : undefined;
}

export function partnerCommentsByVoucher(comments: PortalComment[]) {
  const byVoucher = new Map<string, PortalComment[]>();
  for (const comment of comments) {
    const entries = byVoucher.get(comment.no) ?? [];
    entries.push(comment);
    byVoucher.set(comment.no, entries);
  }
  return byVoucher;
}

export function publicPortalRows(rows: PortalRow[], decisions: PortalDecision[]) {
  const byNumber = new Map(decisions.map((decision) => [decision.no, decision]));
  return rows.map((row) => {
    const decision = byNumber.get(row.no);
    if (decision && row.quoteVersion && decision.quoteVersion === row.quoteVersion) {
      const stage = decision.approved ? "APPROVED" : "DECLINED";
      return { ...row, status: decision.approved ? "အတည်ပြုပြီး" : "အတည်မပြု", stage, quoteVersion: undefined } satisfies PortalRow;
    }
    return row;
  });
}

export function portalRowFilter(row: PortalRow, settled: boolean): Exclude<PortalFilter, "all"> | null {
  if (settled) return "settled";
  if (row.deliveredAt) return "collected";
  if (row.stage === "DONE" || (!row.stage && row.status === "ပြင်ပြီး")) return "repaired";
  if (row.stage === "CANNOT_REPAIR" || row.stage === "DECLINED" ||
    (!row.stage && (row.status === "ပြင်မရ" || row.status === "အတည်မပြု"))) return null;
  return "active";
}

export function portalNeedsDecision(row: Pick<PortalRow, "quoteVersion" | "stage" | "status">) {
  return Boolean(row.quoteVersion) && (row.stage === "WAITING" || (!row.stage && row.status === "အတည်ပြုရန်"));
}

export function portalReceiptTotal(receipt: PortalReceipt) {
  return receipt.lines.reduce((sum, line) => sum + BigInt(line.amount), 0n);
}

export function portalReceiptWithDetails(receipt: PortalReceipt, repairs: ReadonlyMap<string, Pick<PortalRow, "owner" | "work">>): PortalReceipt {
  return {
    ...receipt,
    lines: receipt.lines.map((line) => ({
      ...line,
      owner: line.owner || repairs.get(line.no)?.owner || undefined,
      repair: line.repair || repairs.get(line.no)?.work || undefined,
    })),
  };
}

export function mergePortalReceipt(saved: PortalReceipt, incoming: PortalReceipt): PortalReceipt | null {
  if (saved.id !== incoming.id || saved.paidAt !== incoming.paidAt || saved.lines.length !== incoming.lines.length) return null;
  const matches = saved.lines.every((line, index) => {
    const next = incoming.lines[index];
    return line.no === next.no && line.model === next.model && line.amount === next.amount &&
      line.receivedAt === next.receivedAt && line.deliveredAt === next.deliveredAt;
  });
  if (!matches) return null;
  return {
    ...saved,
    lines: saved.lines.map((line, index) => ({
      ...line,
      owner: line.owner || incoming.lines[index].owner,
      repair: line.repair || incoming.lines[index].repair,
    })),
  };
}

export function portalAmountDue(rows: PortalRow[], receipts: PortalReceipt[]) {
  const paid = new Set(receipts.flatMap((receipt) => receipt.lines.map((line) => line.no)));
  return rows.reduce((sum, row) => sum + (row.due && !paid.has(row.no) ? BigInt(row.due) : 0n), 0n);
}

export function partnerPriceMargin(customerPrice?: string, fee?: string) {
  return customerPrice === undefined || fee === undefined ? null : BigInt(customerPrice) - BigInt(fee);
}

export function partnerMonthlyMargins(rows: PublicPartnerPortal["rows"]) {
  const months = new Map<string, { month: string; count: number; missing: number; customer: bigint; shop: bigint; margin: bigint }>();
  for (const row of rows) {
    if (!row.deliveredAt || !(row.stage === "DONE" || (!row.stage && row.status === "ပြင်ပြီး"))) continue;
    const month = businessDateOf(new Date(row.deliveredAt)).slice(0, 7);
    const total = months.get(month) ?? { month, count: 0, missing: 0, customer: 0n, shop: 0n, margin: 0n };
    if (row.customerPrice === undefined || row.fee === undefined) total.missing++;
    else {
      total.count++;
      total.customer += BigInt(row.customerPrice);
      total.shop += BigInt(row.fee);
      total.margin = total.customer - total.shop;
    }
    months.set(month, total);
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}
