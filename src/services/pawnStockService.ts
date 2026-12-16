import { createHash } from "node:crypto";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canAccessBranch, type AuthUser } from "@/lib/auth";
import { withDescendants } from "@/lib/categoryTree";
import { todayBusinessDate } from "@/lib/dates";
import { maxPawnPrincipal } from "@/lib/pawnTerms";
import { parseStockPawnOpening } from "@/lib/pawnImport";
import { prisma, type Tx } from "@/lib/prisma";
import { nextNumber } from "@/lib/sequence";
import { normalizeImei } from "@/lib/imeiInput";
import { moveStock } from "@/services/stockService";
import type { PawnTerms } from "@/lib/pawnTerms";

const RESOURCE = "PawnStockTransfer";
const MOVEMENT = "PAWN_STOCK_IMPORT";
const UNDO_MOVEMENT = "PAWN_STOCK_IMPORT_UNDO";

export type PawnStockInput = {
  requestId: string; branchId: string; itemId: string; serialId?: string; serial?: string;
  customerName: string; customerPhone: string; condition: string; date: string; dueDate: string;
  principal: string; marketValue: string; renewedFrom: string; paid: string; totalPaid: string;
  credit: string; capitalized: string; monthlyRate: string; earlyRate: string; earlyDays: string;
};

async function pawnCategories(tx: Tx, businessId: string) {
  const categories = await tx.itemCategory.findMany({
    where: { businessId }, select: { id: true, name: true, parentId: true },
  });
  const roots = categories.filter((category) => /^pawn(?:\s*shop)?$/i.test(category.name.trim())).map((category) => category.id);
  return [...withDescendants(roots, categories)];
}

function ownerBranch(user: AuthUser, branchId: string) {
  if (user.roleName !== "Owner" || !canAccessBranch(user, branchId)) {
    throw new ApiError(403, "Only the owner can move pawn stock in an accessible branch");
  }
}

export async function listPawnStock(user: AuthUser, branchId: string) {
  ownerBranch(user, branchId);
  const branch = await prisma.branch.findFirst({ where: { id: branchId, businessId: user.businessId, active: true }, select: { id: true } });
  if (!branch) throw new ApiError(404, "Branch not found");
  const ids = await pawnCategories(prisma, user.businessId);
  const items = await prisma.item.findMany({
    where: {
      businessId: user.businessId, categoryId: { in: ids }, deletedAt: null, trackStock: true,
      stockLevels: { some: { branchId, quantity: { gt: 0 } } },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true, name: true, sku: true, condition: true, trackSerial: true, currency: true,
      stockLevels: { where: { branchId }, select: { quantity: true } },
      serials: { where: { businessId: user.businessId, branchId, status: "IN_STOCK" }, select: { id: true, imei: true }, orderBy: { imei: "asc" } },
    },
  });
  return { today: todayBusinessDate(), items: items.map(({ stockLevels, ...item }) => ({ ...item, quantity: stockLevels[0]?.quantity ?? 0 })) };
}

export async function importPawnStock(user: AuthUser, input: PawnStockInput, terms: PawnTerms) {
  ownerBranch(user, input.branchId);
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const before = { businessId: user.businessId, userId: user.id, branchId: input.branchId, action: "IMPORT", module: "pawn", resourceType: RESOURCE, resourceId: input.requestId };
  const retry = async (tx: Tx) => {
    const previous = await tx.auditLog.findFirst({ where: before });
    if (!previous) return null;
    const saved = JSON.parse(previous.after ?? "{}") as { fingerprint?: string; txnNo?: string };
    const exists = await tx.pawn.findFirst({
      where: { id: input.requestId, businessId: user.businessId, branchId: input.branchId }, select: { txnNo: true },
    });
    if (saved.fingerprint !== fingerprint || !exists) throw new ApiError(409, "Refresh the pawn stock form before trying again");
    return { undoId: previous.id, txnNo: exists.txnNo };
  };
  try {
    return await prisma.$transaction(async (tx) => {
      const saved = await retry(tx);
      if (saved) return saved;
      const categoryIds = await pawnCategories(tx, user.businessId);
      const item = await tx.item.findFirst({
        where: { id: input.itemId, businessId: user.businessId, deletedAt: null, trackStock: true, categoryId: { in: categoryIds } },
        select: { id: true, name: true, trackSerial: true, currency: true },
      });
      const branch = await tx.branch.findFirst({ where: { id: input.branchId, businessId: user.businessId, active: true }, select: { id: true } });
      if (!item || !branch) throw new ApiError(422, "Choose an item in pawn stock and an active branch");
      const serialUnit = input.serialId && item.trackSerial ? await tx.itemSerial.findFirst({
        where: { id: input.serialId, itemId: item.id, businessId: user.businessId, branchId: branch.id, status: "IN_STOCK" },
        select: { id: true, imei: true, updatedAt: true },
      }) : null;
      if (item.trackSerial && !serialUnit) throw new ApiError(422, "Choose the in-stock IMEI for this pawn");
      const parsed = parseStockPawnOpening({
        reference: input.requestId, item: item.name, customer_name: input.customerName, customer_phone: input.customerPhone,
        serial: serialUnit?.imei ?? normalizeImei(input.serial ?? ""), condition: input.condition, intake_date: input.date, due_date: input.dueDate,
        principal: input.principal, market_value: input.marketValue, renewed_from: input.renewedFrom, interest_paid_this_term: input.paid,
        interest_paid_total: input.totalPaid, prepaid_interest: input.credit, capitalized_interest: input.capitalized,
        monthly_rate_percent: input.monthlyRate, early_rate_percent: input.earlyRate, early_days: input.earlyDays,
      }, terms, todayBusinessDate());
      const data = parsed.rows[0]?.data;
      if (!data) throw new ApiError(422, parsed.errors[0]?.reason ?? "Invalid pawn opening balance");
      if (data.principal > maxPawnPrincipal(data.marketValue, terms.advanceLimitBps)) {
        throw new ApiError(422, "Enter a positive advance within the allowed limit");
      }
      const txnNo = await nextNumber(tx, user.businessId, "PAWN");
      await tx.pawn.create({ data: {
        ...terms, ...data, txnNo, id: input.requestId, branchId: branch.id, businessId: user.businessId,
        currency: item.currency, payoutWalletId: null, createdById: user.id,
      } });
      await moveStock(tx, {
        businessId: user.businessId, itemId: item.id, branchId: branch.id, type: "ADJUSTMENT",
        quantity: -1, refType: MOVEMENT, refId: input.requestId, notes: txnNo, createdById: user.id, allowInactive: true,
      });
      const serial = serialUnit ? await tx.itemSerial.update({
        where: { id: serialUnit.id, updatedAt: serialUnit.updatedAt, status: "IN_STOCK" },
        data: { status: "REMOVED" }, select: { id: true, updatedAt: true },
      }) : null;
      const log = await audit(tx, { ...before, after: { txnNo, serial, fingerprint } });
      return { txnNo, undoId: log.id };
    });
  } catch (failure) {
    const { code } = failure as { code?: string };
    if (code === "P2002") {
      const saved = await retry(prisma);
      if (saved) return saved;
      throw new ApiError(409, "This pawn or serial number is already recorded");
    }
    if (code === "P2025") throw new ApiError(409, "Stock changed. Refresh and choose the item again.");
    throw failure;
  }
}

export async function undoPawnStockImport(
  tx: Tx, businessId: string, userId: string,
  log: { resourceId: string | null; branchId: string | null; after: string | null },
) {
  const pawnId = log.resourceId;
  const branchId = log.branchId;
  if (!pawnId || !branchId || !log.after) throw new ApiError(422, "The stock transfer record is incomplete");
  const info = JSON.parse(log.after) as { serial?: { id: string; updatedAt: string } | null };
  const movement = await tx.stockMovement.findFirst({
    where: { businessId, branchId, refType: MOVEMENT, refId: pawnId, quantity: -1 }, select: { itemId: true },
  });
  if (!movement) throw new ApiError(422, "The stock transfer record is incomplete");
  const removed = await tx.pawn.deleteMany({
    where: { id: pawnId, businessId, branchId, version: 0, status: "ACTIVE", payoutWalletId: null },
  });
  if (removed.count !== 1) throw new ApiError(409, "This pawn has changed since it was moved and cannot be undone");
  const item = await tx.item.findFirst({ where: { id: movement.itemId, businessId, deletedAt: null, trackStock: true }, select: { id: true } });
  if (!item) throw new ApiError(409, "Restore the original stock item before undoing this transfer");
  await moveStock(tx, {
    businessId, branchId, itemId: item.id, type: "ADJUSTMENT", quantity: 1,
    refType: UNDO_MOVEMENT, refId: pawnId, createdById: userId, allowInactive: true, allowNegative: true,
  });
  if (info.serial) {
    const restored = await tx.itemSerial.updateMany({
      where: { id: info.serial.id, businessId, branchId, itemId: item.id, status: "REMOVED", updatedAt: new Date(info.serial.updatedAt) },
      data: { status: "IN_STOCK" },
    });
    if (restored.count !== 1) throw new ApiError(409, "The original IMEI has changed and cannot be restored");
  }
  return "Pawn transfer undone and item returned to stock";
}
