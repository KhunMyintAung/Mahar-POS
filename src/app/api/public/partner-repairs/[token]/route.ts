import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { ApiError, handleError, json, parseBody } from "@/lib/api";
import { partnerShopSlug, portalAmountDue, portalIntakeComment, portalNeedsDecision, portalPublicOperation, portalReceiptWithDetails, publicPortalRows, type PublicPartnerPortal } from "@/lib/partnerPortal";
import { partnerAccessCookie, readPortal, requirePartnerShops, tokenPortalId, updatePortal, type PortalRecord } from "@/services/partnerPortalService";

import { prisma } from "@/lib/prisma";
import { partnerPortalReceipts, partnerPortalRows } from "@/lib/partnerWorkspace";
import { readPartnerWorkspace } from "@/services/partnerWorkspaceService";

type Context = { params: Promise<{ token: string }> };

async function portal(req: NextRequest, context: Context) {
  const { token } = await context.params;
  const slug = req.nextUrl.searchParams.get("shop");
  let access = token;
  if (token === "session") {
    if (!slug) throw new ApiError(404, "Partner link not found");
    if (req.method === "POST" && !req.headers.get("content-type")?.startsWith("application/json")) {
      throw new ApiError(415, "JSON required");
    }
    access = req.cookies.get(partnerAccessCookie(slug))?.value ?? "";
    if (!access) throw new ApiError(404, "ဒီ browser မှာ ဆိုင်ကပို့ပေးတဲ့ ဝင်ခွင့်လင့်ခ်ကို အရင်ဖွင့်ပါ။");
  }
  const id = tokenPortalId(access);
  const row = id ? await readPortal(id) : null;
  if (!id || !row) throw new ApiError(404, "Partner link not found");
  const record = JSON.parse(row.value) as PortalRecord;
  if (slug !== null && slug !== partnerShopSlug(record.partner)) throw new ApiError(404, "Partner link not found");
  await requirePartnerShops(row.businessId);
  if (!record.branchId && process.env.NODE_ENV !== "development") throw new ApiError(404, "Partner link not found");
  const branchId = record.branchId;
  const workspace = branchId ? await readPartnerWorkspace(row.businessId, branchId) : undefined;
  if (branchId && (!workspace?.partners.some(({ name, portalId }) => name === record.partner && portalId === id) ||
    !await prisma.branch.findFirst({ where: { id: branchId, businessId: row.businessId, active: true }, select: { id: true } }))) {
    throw new ApiError(404, "Partner link not found");
  }
  const project = (current: PortalRecord): PortalRecord => workspace ? {
    ...current, rows: partnerPortalRows(workspace.jobs, record.partner), receipts: partnerPortalReceipts(workspace, record.partner),
  } : current;
  return { id, row, record: project(record), project };
}

function response(record: PortalRecord) {
  const synced = new Set(record.rows.map((row) => row.requestId));
  const enteredPrices = new Map((record.customerPrices ?? []).map(({ no, amount }) => [no, amount]));
  const intakes = new Map(record.requests.map((request) => [request.requestId, request]));
  const rowsByVoucher = new Map(record.rows.map((row) => [row.no, row]));
  const receipts = (record.receipts ?? []).map((receipt) => portalReceiptWithDetails(receipt, rowsByVoucher));
  const vouchers = new Set(record.rows.map((row) => row.no));
  const data: PublicPartnerPortal = {
    partner: record.partner,
    currency: record.currency,
    rows: publicPortalRows(record.rows, record.decisions).map((row) => ({
      ...row,
      customerPrice: enteredPrices.has(row.no)
        ? enteredPrices.get(row.no) ?? undefined
        : row.requestId ? intakes.get(row.requestId)?.customerPrice : undefined,
    })),
    requests: record.requests.filter(({ requestId }) => !synced.has(requestId)),
    receipts,
    amountDue: portalAmountDue(record.rows, receipts).toString(),
    comments: [
      ...record.rows.flatMap(({ no, requestId }) => {
        const comment = requestId ? portalIntakeComment(intakes.get(requestId), no) : undefined;
        return comment ? [comment] : [];
      }),
      ...(record.comments ?? []).filter(({ no }) => vouchers.has(no)),
    ],
  };
  const result = json(data);
  result.headers.set("Cache-Control", "private, no-store");
  result.headers.set("Referrer-Policy", "no-referrer");
  return result;
}

export async function GET(req: NextRequest, context: Context) {
  try {
    const { record } = await portal(req, context);
    return response(record);
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: NextRequest, context: Context) {
  try {
    const { id, row, project } = await portal(req, context);
    const body = await parseBody(req, portalPublicOperation);
    const at = new Date().toISOString();
    const decisionCommentId = body.action === "decide" && body.comment ? randomUUID() : undefined;
    function apply(current: PortalRecord): PortalRecord {
      if (body.action === "intake" || body.action === "intake-batch") {
        const items = body.action === "intake-batch" ? body.items : [body];
        const existing = new Set(current.requests.map((request) => request.requestId));
        const additions = items.filter(({ requestId }) => !existing.has(requestId));
        if (!additions.length) return current;
        const synced = new Set(current.rows.map(({ requestId }) => requestId));
        if (current.requests.filter(({ requestId }) => !synced.has(requestId)).length + additions.length > 1000) {
          throw new ApiError(409, "Partner request limit reached");
        }
        return {
          ...current, requests: [...current.requests, ...additions.map(({ requestId, model, owner, issue, customerPrice, comment }) => ({
            requestId, model, owner, issue, customerPrice, comment, at,
          }))],
        };
      }
      if (body.action === "customer-price") {
        if (!current.rows.some(({ no }) => no === body.no)) throw new ApiError(404, "Repair not found");
        return {
          ...current,
          customerPrices: [
            ...(current.customerPrices ?? []).filter(({ no }) => no !== body.no),
            { no: body.no, amount: body.amount },
          ],
        };
      }
      if (body.action === "comment") {
        if (!current.rows.some(({ no }) => no === body.no)) throw new ApiError(404, "Repair not found");
        const comments = current.comments ?? [];
        const existing = comments.find((comment) => comment.id === body.id);
        if (existing) {
          if (existing.no === body.no && existing.text === body.text) return current;
          throw new ApiError(409, "Comment already exists");
        }
        if (comments.length >= 5000) throw new ApiError(409, "Comment limit reached");
        return { ...current, comments: [...comments, { id: body.id, no: body.no, text: body.text, at }] };
      }
      const existing = current.decisions.find((decision) => decision.no === body.no && decision.quoteVersion === body.quoteVersion);
      if (existing?.approved === body.approved) return current;
      const quote = current.rows.find((row) =>
        row.no === body.no && row.quoteVersion === body.quoteVersion && portalNeedsDecision(row),
      );
      if (!quote || existing) throw new ApiError(409, "This quote has changed. Refresh and check it again.");
      const comments = current.comments ?? [];
      if (decisionCommentId && comments.length >= 5000) throw new ApiError(409, "Comment limit reached");
      return {
        ...current,
        comments: decisionCommentId && body.comment
          ? [...comments, { id: decisionCommentId, no: body.no, text: body.comment, at }]
          : current.comments,
        decisions: [
          ...current.decisions.filter((decision) => decision.no !== body.no),
          { no: body.no, quoteVersion: body.quoteVersion, approved: body.approved, at },
        ],
      };
    }
    const updated = await updatePortal(id, row.businessId, (current) => {
      const next = apply(project(current));
      return current.branchId ? { ...next, rows: current.rows, receipts: current.receipts } : next;
    });
    return response(project(updated));
  } catch (error) {
    return handleError(error);
  }
}
