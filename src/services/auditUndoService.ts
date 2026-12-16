import { Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { undoOffer } from "@/lib/auditUndoOffer";
import { CATEGORY_SEP } from "@/lib/productCsv";
import { cancelSaleOrPurchase } from "@/services/posService";
import { reverseIncomeExpense } from "@/services/incomeExpenseService";
import { postLedger, reverseLedgerEntries, reverseTransfer } from "@/services/walletService";
import { moveStock } from "@/services/stockService";
import { cancelStockCount } from "@/services/stockCountService";
import { undoPawnStockImport } from "@/services/pawnStockService";

const REASON = "Undone from the audit log";

type Log = {
  id: string;
  action: string;
  module: string;
  resourceType: string | null;
  resourceId: string | null;
  before: string | null;
  after: string | null;
  reason: string | null;
  branchId: string | null;
  createdAt: Date;
};

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function near(a: Date, b: Date) {
  return Math.abs(a.getTime() - b.getTime()) < 20_000;
}

/** Puts back what one audit entry changed. Shop owner only; the route checks the role.
 *  Writes an UNDO entry. Refuses, without changing anything, when the action cannot be reversed safely. */
export async function undoAuditEntry(tx: Tx, opts: { businessId: string; userId: string; logId: string; branchIds?: readonly string[] }) {
  const log = await tx.auditLog.findFirst({ where: { id: opts.logId, businessId: opts.businessId } });
  if (!log) throw new ApiError(404, "Audit entry not found");
  if (log.resourceType === "PawnStockTransfer" && opts.branchIds && (!log.branchId || !opts.branchIds.includes(log.branchId))) {
    throw new ApiError(403, "No access to this branch");
  }
  const offer = undoOffer(log);
  if (!offer.can) throw new ApiError(422, offer.why);
  const prior = await tx.auditLog.findFirst({
    where: { businessId: opts.businessId, action: "UNDO", after: { contains: `"undoOf":"${log.id}"` } },
  });
  if (prior) throw new ApiError(422, "This action was already undone.");

  const summary = await apply(tx, opts.businessId, opts.userId, log);
  await audit(tx, {
    businessId: opts.businessId,
    userId: opts.userId,
    branchId: log.branchId,
    action: "UNDO",
    module: log.module,
    resourceType: log.resourceType ?? undefined,
    resourceId: log.resourceId ?? undefined,
    reason: REASON,
    before: log.after ? parse(log.after) : undefined,
    after: { undoOf: log.id, summary },
  });
  return { summary };
}

async function apply(tx: Tx, businessId: string, userId: string, log: Log): Promise<string> {
  const type = log.resourceType ?? "";
  const id = log.resourceId ?? "";
  if (log.action === "COMPLETE" && type === "StockCount") return undoStockCountFinish(tx, businessId, userId, id);
  if (log.action === "CREATE" && type === "StockCount") return undoStockCountStart(tx, businessId, userId, id);
  if (log.action === "IMPORT" && log.module === "item") return undoItemImport(tx, businessId, userId, log);
  if (log.action === "IMPORT" && log.module === "pawn" && type === "PawnStockTransfer") return undoPawnStockImport(tx, businessId, userId, log);
  if (log.action === "CREATE" && type === "Sale") {
    await cancelSaleOrPurchase(tx, "sale", { id, reason: REASON, userId, businessId });
    return "Sale cancelled and its stock and wallet movements put back";
  }
  if (log.action === "CREATE" && type === "Purchase") {
    await cancelSaleOrPurchase(tx, "purchase", { id, reason: REASON, userId, businessId });
    return "Purchase cancelled and its stock and wallet movements put back";
  }
  if (log.action === "CREATE" && type === "IncomeExpense") {
    await reverseIncomeExpense(tx, { id, reason: REASON, userId, businessId });
    return "Income or expense entry reversed";
  }
  if (log.action === "CREATE" && type === "WalletTransfer") {
    await reverseTransfer(tx, { transferId: id, reason: REASON, userId, businessId });
    return "Wallet transfer reversed";
  }
  if (log.action === "CREATE" && type === "Receivable") return undoOpenDebt(tx, businessId, id, "receivable");
  if (log.action === "CREATE" && type === "Payable") return undoOpenDebt(tx, businessId, id, "payable");
  if (log.action === "CREATE" && type === "ReceivablePayment") return undoReceivablePayment(tx, businessId, userId, id);
  if (log.action === "CREATE" && type === "PayablePayment") return undoPayablePayment(tx, businessId, userId, id);
  if (log.action === "CREATE" && type === "Item") return undoItemCreate(tx, businessId, id);
  if (log.action === "DELETE" && type === "Item") return undoItemDelete(tx, businessId, id);
  if (log.action === "UPDATE" && type === "Item") return undoItemUpdate(tx, businessId, log);
  if (log.action === "ADJUST" && log.module === "stock") return undoStockAdjust(tx, businessId, userId, log);
  if (log.action === "ADJUST" && log.module === "wallet") return undoWalletAdjust(tx, businessId, userId, log);
  throw new ApiError(422, "This action cannot be undone.");
}

async function undoStockCountFinish(tx: Tx, businessId: string, userId: string, id: string) {
  const count = await tx.stockCount.findFirst({ where: { id, businessId } });
  if (!count) throw new ApiError(404, "Stock count not found");
  if (count.status === "UNDONE") throw new ApiError(422, "This stock count was already undone.");
  if (count.status !== "COMPLETED") throw new ApiError(422, "This stock count was not finished, so there is nothing to put back.");

  const foundNote = `${count.txnNo} — found in stock count`;
  const missingNote = `${count.txnNo} — not found in stock count`;
  const [found, missing, movements] = await Promise.all([
    tx.itemSerial.findMany({ where: { businessId, notes: { contains: foundNote } } }),
    tx.itemSerial.findMany({ where: { businessId, notes: { contains: missingNote } } }),
    tx.stockMovement.findMany({ where: { businessId, refType: "STOCK_COUNT", refId: count.id } }),
  ]);
  for (const s of found) {
    if (s.status !== "IN_STOCK") throw new ApiError(422, `IMEI ${s.imei} from this count has since left stock, so the count cannot be undone.`);
  }
  for (const s of missing) {
    if (s.status !== "REMOVED") throw new ApiError(422, `IMEI ${s.imei} from this count is not in the state the count left it, so the count cannot be undone.`);
  }
  for (const s of found) await tx.itemSerial.update({ where: { id: s.id }, data: { status: "REMOVED" } });
  for (const s of missing) await tx.itemSerial.update({ where: { id: s.id }, data: { status: "IN_STOCK" } });

  for (const m of movements) {
    if (m.quantity === 0) continue;
    await moveStock(tx, {
      businessId, itemId: m.itemId, branchId: m.branchId, type: "STOCK_COUNT", quantity: -m.quantity,
      refType: "STOCK_COUNT_UNDO", refId: count.id, notes: `Undo ${count.txnNo}`, createdById: userId,
      allowNegative: false, allowInactive: true,
    });
  }
  await tx.stockCount.update({
    where: { id: count.id },
    data: { status: "UNDONE", notes: [count.notes, "Undone from the audit log"].filter(Boolean).join("\n") },
  });
  return `${count.txnNo} stock corrections put back`;
}

async function undoStockCountStart(tx: Tx, businessId: string, userId: string, id: string) {
  const count = await tx.stockCount.findFirst({ where: { id, businessId } });
  if (!count) throw new ApiError(404, "Stock count not found");
  if (count.status === "COMPLETED") throw new ApiError(422, "This count was finished. Undo the finish entry, not the one that started it.");
  if (count.status !== "OPEN") throw new ApiError(422, "This stock count is no longer open, so starting it cannot be undone.");
  await cancelStockCount(tx, { businessId, userId, id });
  return `${count.txnNo} cancelled. No stock had changed.`;
}

async function undoOpenDebt(tx: Tx, businessId: string, id: string, kind: "receivable" | "payable") {
  if (kind === "receivable") {
    const rec = await tx.receivable.findFirst({ where: { id, businessId }, include: { payments: true } });
    if (!rec || rec.deletedAt) throw new ApiError(404, "That debt is no longer there, so it cannot be undone.");
    if (rec.payments.length > 0 || rec.paidAmount > 0n) throw new ApiError(422, "This debt has payments. Undo those payments first.");
    if (rec.status === "CANCELLED") throw new ApiError(422, "This debt is already cancelled.");
    await tx.receivable.update({ where: { id }, data: { status: "CANCELLED", remainingAmount: 0n } });
    return `${rec.txnNo} cancelled`;
  }
  const pay = await tx.payable.findFirst({ where: { id, businessId }, include: { payments: true } });
  if (!pay || pay.deletedAt) throw new ApiError(404, "That debt is no longer there, so it cannot be undone.");
  if (pay.payments.length > 0 || pay.paidAmount > 0n) throw new ApiError(422, "This debt has payments. Undo those payments first.");
  if (pay.status === "CANCELLED") throw new ApiError(422, "This debt is already cancelled.");
  await tx.payable.update({ where: { id }, data: { status: "CANCELLED", remainingAmount: 0n } });
  return `${pay.txnNo} cancelled`;
}

async function undoReceivablePayment(tx: Tx, businessId: string, userId: string, id: string) {
  const payment = await tx.receivablePayment.findUnique({ where: { id }, include: { receivable: true } });
  if (!payment || payment.receivable.businessId !== businessId || payment.receivable.deletedAt) {
    throw new ApiError(404, "That payment is no longer there, so it cannot be undone.");
  }
  const rec = payment.receivable;
  const paid = rec.paidAmount - payment.amount;
  const remaining = rec.remainingAmount + payment.amount;
  if (paid < 0n) throw new ApiError(422, "This payment does not match the amount stored, so it cannot be undone.");
  await reverseLedgerEntries(tx, businessId, "CREDIT_COLLECT", payment.id, userId, REASON);
  await tx.receivable.update({
    where: { id: rec.id },
    data: { paidAmount: paid, remainingAmount: remaining, status: remaining === rec.originalAmount ? "UNPAID" : "PARTIAL" },
  });
  await tx.receivablePayment.delete({ where: { id: payment.id } });
  return `Payment on ${rec.txnNo} put back`;
}

async function undoPayablePayment(tx: Tx, businessId: string, userId: string, id: string) {
  const payment = await tx.payablePayment.findUnique({ where: { id }, include: { payable: true } });
  if (!payment || payment.payable.businessId !== businessId || payment.payable.deletedAt) {
    throw new ApiError(404, "That payment is no longer there, so it cannot be undone.");
  }
  const pay = payment.payable;
  const paid = pay.paidAmount - payment.amount;
  const remaining = pay.remainingAmount + payment.amount;
  if (paid < 0n) throw new ApiError(422, "This payment does not match the amount stored, so it cannot be undone.");
  await reverseLedgerEntries(tx, businessId, "PAYABLE_PAY", payment.id, userId, REASON);
  const expense = await tx.incomeExpense.findFirst({ where: { payablePaymentId: payment.id, status: "COMPLETED" } });
  if (expense) await reverseIncomeExpense(tx, { id: expense.id, reason: REASON, userId, businessId });
  await tx.payable.update({
    where: { id: pay.id },
    data: { paidAmount: paid, remainingAmount: remaining, status: remaining === pay.originalAmount ? "UNPAID" : "PARTIAL" },
  });
  await tx.payablePayment.delete({ where: { id: payment.id } });
  return `Payment on ${pay.txnNo} put back`;
}

async function undoItemCreate(tx: Tx, businessId: string, id: string) {
  const item = await tx.item.findFirst({ where: { id, businessId } });
  if (!item || item.deletedAt) throw new ApiError(422, "That item is no longer there, so creating it cannot be undone.");
  const [sold, bought, movements, level] = await Promise.all([
    tx.saleLine.findFirst({ where: { itemId: id }, select: { id: true } }),
    tx.purchaseLine.findFirst({ where: { itemId: id }, select: { id: true } }),
    tx.stockMovement.findFirst({ where: { businessId, itemId: id }, select: { id: true } }),
    tx.stockLevel.findFirst({ where: { itemId: id, quantity: { not: 0 } }, select: { id: true } }),
  ]);
  if (sold || bought || movements || level) throw new ApiError(422, `${item.name} has been used since it was added, so adding it cannot be undone.`);
  await tx.itemBarcode.deleteMany({ where: { itemId: id } });
  await tx.itemModelTag.deleteMany({ where: { itemId: id } });
  await tx.stockLevel.deleteMany({ where: { itemId: id } });
  await tx.item.update({ where: { id }, data: { deletedAt: new Date(), active: false } });
  return `${item.name} removed`;
}

async function undoItemDelete(tx: Tx, businessId: string, id: string) {
  const item = await tx.item.findFirst({ where: { id, businessId } });
  if (!item) throw new ApiError(404, "Item not found");
  if (!item.deletedAt) throw new ApiError(422, "This item is already on the list.");
  const clash = await tx.item.findFirst({ where: { businessId, sku: item.sku, deletedAt: null, id: { not: id } }, select: { id: true } });
  if (clash) throw new ApiError(422, `Another item already uses SKU ${item.sku}, so this one cannot be put back.`);
  await tx.item.update({ where: { id }, data: { deletedAt: null, active: true } });
  return `${item.name} put back on the list`;
}

async function undoItemUpdate(tx: Tx, businessId: string, log: Log) {
  const before = parse<{ name?: string; sellingPrice?: string }>(log.before);
  const after = parse<{ name?: string; sellingPrice?: string }>(log.after);
  if (!before || (before.name === undefined && before.sellingPrice === undefined)) {
    throw new ApiError(422, "This item edit did not keep the previous name and price, so it cannot be undone.");
  }
  const item = await tx.item.findFirst({ where: { id: log.resourceId ?? "", businessId, deletedAt: null } });
  if (!item) throw new ApiError(404, "Item not found");
  if (after?.name && item.name !== after.name && item.name !== before.name) {
    throw new ApiError(422, `${item.name} was edited again, so this entry cannot be undone.`);
  }
  await tx.item.update({
    where: { id: item.id },
    data: {
      ...(before.name !== undefined ? { name: before.name } : {}),
      ...(before.sellingPrice !== undefined ? { sellingPrice: BigInt(before.sellingPrice) } : {}),
    },
  });
  return `${before.name ?? item.name} name and price put back`;
}

async function undoStockAdjust(tx: Tx, businessId: string, userId: string, log: Log) {
  const after = parse<{ reasonType?: string; quantity?: number; repairJob?: string | null }>(log.after);
  if (!after || !after.reasonType || !after.quantity || !log.resourceId || !log.branchId) {
    throw new ApiError(422, "This stock adjustment did not keep what it changed, so it cannot be undone.");
  }
  if (after.repairJob) throw new ApiError(422, "A part used on a repair is put back from the repair, not from the log.");
  const item = await tx.item.findFirst({ where: { id: log.resourceId, businessId, deletedAt: null } });
  if (!item) throw new ApiError(404, "Item not found");
  if (item.trackSerial) throw new ApiError(422, "This adjustment moved phone IMEIs that the log did not keep, so it cannot be undone.");
  const movements = await tx.stockMovement.findMany({
    where: { businessId, itemId: item.id, branchId: log.branchId, quantity: after.quantity, type: after.reasonType },
  });
  const hit = movements.filter((m) => near(m.createdAt, log.createdAt) && (log.reason ? m.notes === log.reason : true));
  if (hit.length !== 1) throw new ApiError(422, "The stock movement for this entry cannot be found, so it cannot be undone.");
  await moveStock(tx, {
    businessId, itemId: item.id, branchId: log.branchId, type: after.reasonType, quantity: -after.quantity,
    refType: "ADJUSTMENT_UNDO", refId: log.id, notes: `Undo: ${log.reason ?? item.name}`, createdById: userId,
    allowNegative: false, allowInactive: true,
  });
  return `${item.name} stock adjustment put back`;
}

async function undoWalletAdjust(tx: Tx, businessId: string, userId: string, log: Log) {
  const after = parse<{ direction?: "DEBIT" | "CREDIT"; amount?: string }>(log.after);
  if (!after?.direction || after.amount === undefined || !log.resourceId) {
    throw new ApiError(422, "This wallet adjustment did not keep what it changed, so it cannot be undone.");
  }
  const amount = BigInt(after.amount);
  const entries = await tx.walletLedgerEntry.findMany({
    where: { businessId, walletId: log.resourceId, refType: "ADJUSTMENT", direction: after.direction, amount, description: log.reason },
  });
  const hit = entries.filter((e) => near(e.createdAt, log.createdAt));
  if (hit.length !== 1) throw new ApiError(422, "The wallet movement for this entry cannot be found, so it cannot be undone.");
  const entry = hit[0];
  const already = await tx.walletLedgerEntry.findFirst({ where: { businessId, refType: "REVERSAL", refId: entry.id } });
  if (already) throw new ApiError(422, "This wallet adjustment was already undone.");
  await postLedger(tx, {
    businessId, walletId: entry.walletId, direction: entry.direction === "DEBIT" ? "CREDIT" : "DEBIT",
    amount: entry.amount, refType: "REVERSAL", refId: entry.id, description: `Undo: ${log.reason ?? "adjustment"}`,
    createdById: userId,
  });
  return "Wallet adjustment put back";
}

interface ImportChange { field: string; from: string; to: string }
interface ImportAfter {
  created?: number;
  newItems?: string[];
  newItemIds?: { id: string; name: string }[];
  changed?: { id?: string; name: string; changes: ImportChange[] }[];
  branchId?: string;
}

async function undoItemImport(tx: Tx, businessId: string, userId: string, log: Log) {
  const after = parse<ImportAfter>(log.after);
  if (!after) throw new ApiError(422, "This import did not keep what it changed, so it cannot be undone.");
  if ((after.created ?? 0) > (after.newItemIds?.length ?? after.newItems?.length ?? 0)) {
    throw new ApiError(422, "This import added more items than the log kept, so it cannot be undone.");
  }
  const stockTouched = (after.changed ?? []).some((row) => row.changes.some((c) => c.field === "stock"));
  let branchId = log.branchId ?? after.branchId ?? null;
  if (stockTouched && !branchId) branchId = await onlyBranch(tx, businessId);

  const created = after.newItemIds?.length
    ? after.newItemIds
    : await namesToIds(tx, businessId, after.newItems ?? []);
  for (const row of created) await removeImportedItem(tx, businessId, userId, log.id, row.id, branchId);

  for (const row of after.changed ?? []) {
    const itemId = row.id ?? (await namesToIds(tx, businessId, [row.name]))[0]?.id;
    if (!itemId) throw new ApiError(422, `${row.name} from this import cannot be found, so the import cannot be undone.`);
    await restoreImportedItem(tx, businessId, userId, log.id, itemId, row.name, row.changes, branchId);
  }
  return "Item import put back";
}

async function onlyBranch(tx: Tx, businessId: string) {
  const branches = await tx.branch.findMany({ where: { businessId, active: true }, select: { id: true } });
  if (branches.length === 1) return branches[0].id;
  throw new ApiError(422, "This import did not record which branch the stock was put in, so it cannot be undone.");
}

async function namesToIds(tx: Tx, businessId: string, names: string[]) {
  const out: { id: string; name: string }[] = [];
  for (const name of names) {
    const found = await tx.item.findMany({ where: { businessId, name, deletedAt: null }, select: { id: true, name: true } });
    if (found.length !== 1) throw new ApiError(422, `${name} from this import cannot be matched to one item, so the import cannot be undone.`);
    out.push(found[0]);
  }
  return out;
}

async function removeImportedItem(tx: Tx, businessId: string, userId: string, logId: string, itemId: string, branchId: string | null) {
  const item = await tx.item.findFirst({ where: { id: itemId, businessId } });
  if (!item || item.deletedAt) throw new ApiError(422, "An item this import added is no longer there, so the import cannot be undone.");
  const [sold, bought] = await Promise.all([
    tx.saleLine.findFirst({ where: { itemId }, select: { id: true } }),
    tx.purchaseLine.findFirst({ where: { itemId }, select: { id: true } }),
  ]);
  if (sold || bought) throw new ApiError(422, `${item.name} has been sold or bought since the import, so the import cannot be undone.`);
  const movements = await tx.stockMovement.findMany({ where: { businessId, itemId } });
  if (movements.some((m) => m.type !== "IMPORT")) {
    throw new ApiError(422, `${item.name} stock has moved since the import, so the import cannot be undone.`);
  }
  for (const m of movements) {
    if (!branchId && movements.some((x) => x.branchId !== m.branchId)) {
      throw new ApiError(422, "This import did not record which branch the stock was put in, so it cannot be undone.");
    }
    await moveStock(tx, {
      businessId, itemId, branchId: m.branchId, type: "IMPORT", quantity: -m.quantity,
      refType: "IMPORT_UNDO", refId: logId, notes: `Undo import of ${item.name}`, createdById: userId,
      allowNegative: false, allowInactive: true,
    });
  }
  await tx.itemBarcode.deleteMany({ where: { itemId } });
  await tx.itemModelTag.deleteMany({ where: { itemId } });
  await tx.stockLevel.deleteMany({ where: { itemId } });
  await tx.item.update({ where: { id: itemId }, data: { deletedAt: new Date(), active: false } });
}

async function restoreImportedItem(
  tx: Tx, businessId: string, userId: string, logId: string, itemId: string, name: string, changes: ImportChange[], branchId: string | null,
) {
  const item = await tx.item.findFirst({ where: { id: itemId, businessId, deletedAt: null } });
  if (!item) throw new ApiError(422, `${name} from this import cannot be found, so the import cannot be undone.`);
  const data: { costPrice?: bigint; sellingPrice?: bigint; categoryId?: string | null; model?: string | null; variant?: string | null } = {};
  for (const c of changes) {
    if (c.field === "cost") {
      if (item.costPrice !== BigInt(c.to)) throw new ApiError(422, `${item.name} was changed again, so this import cannot be undone.`);
      data.costPrice = BigInt(c.from);
    } else if (c.field === "price") {
      if (item.sellingPrice !== BigInt(c.to)) throw new ApiError(422, `${item.name} was changed again, so this import cannot be undone.`);
      data.sellingPrice = BigInt(c.from);
    } else if (c.field === "category") {
      data.categoryId = await categoryIdByLabel(tx, businessId, c.from);
    } else if (c.field === "model" || c.field === "variant") {
      if (item[c.field] !== c.to) throw new ApiError(422, `${item.name} was changed again, so this import cannot be undone.`);
      data[c.field] = c.from || null;
    } else if (c.field === "stock") {
      if (!branchId) throw new ApiError(422, "This import did not record which branch the stock was put in, so it cannot be undone.");
      const level = await tx.stockLevel.findUnique({ where: { itemId_branchId: { itemId, branchId } }, select: { quantity: true } });
      const now = level?.quantity ?? 0;
      if (now !== Number(c.to)) throw new ApiError(422, `${item.name} stock has moved since the import, so the import cannot be undone.`);
      const diff = Number(c.from) - now;
      if (diff !== 0) {
        await moveStock(tx, {
          businessId, itemId, branchId, type: "IMPORT", quantity: diff,
          refType: "IMPORT_UNDO", refId: logId, notes: `Undo import stock of ${item.name}`, createdById: userId,
          allowNegative: false, allowInactive: true,
        });
      }
    }
  }
  if (Object.keys(data).length) await tx.item.update({ where: { id: itemId }, data });
}

async function categoryIdByLabel(tx: Tx, businessId: string, label: string) {
  if (!label || label === "—") return null;
  let parentId: string | null = null;
  let id: string | null = null;
  for (const name of label.split(CATEGORY_SEP)) {
    const cat: { id: string } | null = await tx.itemCategory.findFirst({ where: { businessId, name, parentId }, select: { id: true } });
    if (!cat) throw new ApiError(422, `Cannot undo this import: category ${label} is no longer there.`);
    id = cat.id;
    parentId = cat.id;
  }
  return id;
}
