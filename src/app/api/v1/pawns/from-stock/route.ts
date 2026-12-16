import { z } from "zod";
import { ApiError, json, parseBody, withAuth } from "@/lib/api";
import { canAccessBranch } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { undoAuditEntry } from "@/services/auditUndoService";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";
import { importPawnStock, listPawnStock } from "@/services/pawnStockService";

const small = z.string().trim().max(32).default("");
const schema = z.object({
  requestId: z.uuid(), branchId: z.string().min(1), itemId: z.string().min(1),
  serialId: z.string().min(1).optional(), serial: z.string().trim().max(80).optional(),
  customerName: z.string().trim().min(1).max(120), customerPhone: z.string().trim().max(40).default(""),
  condition: z.string().trim().max(1500).default(""),
  date: small, dueDate: small, principal: small, marketValue: small, renewedFrom: small,
  paid: small, totalPaid: small, credit: small, capitalized: small, monthlyRate: small, earlyRate: small, earlyDays: small,
});
const undo = z.object({ undoId: z.uuid(), confirm: z.literal(true) });

export const GET = withAuth("pawn.manage", async ({ req, user }) => {
  await requireEnabledPawnTerms(user.businessId);
  return json(await listPawnStock(user, req.nextUrl.searchParams.get("branchId") ?? ""));
});

export const POST = withAuth("pawn.manage", async ({ req, user }) => {
  const input = await parseBody(req, schema);
  const terms = await requireEnabledPawnTerms(user.businessId);
  return json(await importPawnStock(user, input, terms));
});

export const DELETE = withAuth("pawn.manage", async ({ req, user }) => {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the shop owner can undo an action.");
  const input = await parseBody(req, undo);
  const result = await prisma.$transaction(async (tx) => {
    const entry = await tx.auditLog.findFirst({
      where: { id: input.undoId, businessId: user.businessId, action: "IMPORT", module: "pawn", resourceType: "PawnStockTransfer" },
      select: { branchId: true },
    });
    if (!entry?.branchId || !canAccessBranch(user, entry.branchId)) throw new ApiError(404, "Audit entry not found");
    return undoAuditEntry(tx, { businessId: user.businessId, userId: user.id, logId: input.undoId });
  });
  return json(result);
});
