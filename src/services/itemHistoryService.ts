import type { Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { toLedgerRow, toPriceRow, type LedgerRow, type PriceRow } from "@/lib/itemHistory";

/** Item Detail: the stock ledger and the purchase price history.
 *
 *  Both are already written as stock changes and purchases happen. StockMovement is the
 *  ledger (date, signed quantity, balance after, who, and the voucher id). PurchaseLine is
 *  the price history (unit cost and quantity, on the purchase that names the day and the
 *  supplier). This only reads them and fills in the voucher number and the staff name. */

const REF_GROUP: Record<string, "purchase" | "sale" | "repair" | "count" | "transfer"> = {
  PURCHASE: "purchase",
  PURCHASE_CANCEL: "purchase",
  SALE: "sale",
  SALE_CANCEL: "sale",
  REPAIR: "repair",
  STOCK_COUNT: "count",
  STOCK_TRANSFER: "transfer",
};

export interface ItemHistory {
  item: {
    id: string;
    name: string;
    sku: string;
    barcode: string | null;
    category: string | null;
    unit: string | null;
    costPrice: bigint;
    sellingPrice: bigint;
    trackStock: boolean;
    totalQty: number;
  };
  ledger: LedgerRow[];
  priceHistory: PriceRow[];
}

function idsFor(movements: { refType: string | null; refId: string | null }[], group: (typeof REF_GROUP)[string]): string[] {
  return [...new Set(movements.filter((m) => m.refId && REF_GROUP[m.refType ?? ""] === group).map((m) => m.refId!))];
}

export async function loadItemHistory(
  db: Tx,
  opts: { businessId: string; itemId: string; branchIds?: string[]; seeCost: boolean },
): Promise<ItemHistory> {
  const item = await db.item.findFirst({
    where: { id: opts.itemId, businessId: opts.businessId, deletedAt: null },
    select: {
      id: true, name: true, sku: true, barcode: true, costPrice: true, sellingPrice: true, trackStock: true,
      category: { select: { name: true } },
      unit: { select: { name: true } },
      stockLevels: { select: { branchId: true, quantity: true } },
    },
  });
  if (!item) throw new ApiError(404, "Item not found");

  const branchWhere = opts.branchIds ? { branchId: { in: opts.branchIds } } : {};
  const levels = opts.branchIds ? item.stockLevels.filter((l) => opts.branchIds!.includes(l.branchId)) : item.stockLevels;

  const [movements, lines] = await Promise.all([
    db.stockMovement.findMany({
      where: { businessId: opts.businessId, itemId: item.id, ...branchWhere },
      orderBy: { createdAt: "desc" },
      select: {
        id: true, type: true, quantity: true, qtyAfter: true, createdAt: true, notes: true,
        branchId: true, createdById: true, refType: true, refId: true,
      },
    }),
    db.purchaseLine.findMany({
      where: { itemId: item.id, purchase: { businessId: opts.businessId, deletedAt: null, ...branchWhere } },
      select: {
        id: true, quantity: true, unitCost: true,
        purchase: { select: { date: true, txnNo: true, status: true, supplierId: true, createdAt: true } },
      },
    }),
  ]);

  const userIds = [...new Set(movements.map((m) => m.createdById))];
  const branchIds = [...new Set([...movements.map((m) => m.branchId), ...levels.map((l) => l.branchId)])];
  // A trade-in reaches the shelf later, and the movement points at the phone, not the voucher.
  const serialIds = [...new Set(movements.filter((m) => m.refType === "ItemSerial" && m.refId).map((m) => m.refId!))];
  const serials = serialIds.length
    ? await db.itemSerial.findMany({ where: { businessId: opts.businessId, id: { in: serialIds } }, select: { id: true, imei: true, purchaseId: true } })
    : [];
  const purchaseIds = [...new Set([...idsFor(movements, "purchase"), ...serials.map((s) => s.purchaseId).filter((id): id is string => Boolean(id))])];
  const saleIds = idsFor(movements, "sale");
  const repairIds = idsFor(movements, "repair");
  const countIds = idsFor(movements, "count");
  const transferIds = idsFor(movements, "transfer");
  const supplierIds = [...new Set(lines.map((l) => l.purchase.supplierId).filter((id): id is string => Boolean(id)))];

  const [users, branches, purchases, sales, repairs, counts, transfers, suppliers] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { businessId: opts.businessId, id: { in: userIds } }, select: { id: true, name: true } }) : [],
    branchIds.length ? db.branch.findMany({ where: { businessId: opts.businessId, id: { in: branchIds } }, select: { id: true, name: true } }) : [],
    purchaseIds.length ? db.purchase.findMany({ where: { businessId: opts.businessId, id: { in: purchaseIds }, deletedAt: null, ...branchWhere }, select: { id: true, txnNo: true } }) : [],
    saleIds.length ? db.sale.findMany({ where: { businessId: opts.businessId, id: { in: saleIds } }, select: { id: true, txnNo: true } }) : [],
    repairIds.length ? db.repairJob.findMany({ where: { businessId: opts.businessId, id: { in: repairIds } }, select: { id: true, jobNo: true } }) : [],
    countIds.length ? db.stockCount.findMany({ where: { businessId: opts.businessId, id: { in: countIds } }, select: { id: true, txnNo: true } }) : [],
    transferIds.length ? db.stockTransfer.findMany({ where: { businessId: opts.businessId, id: { in: transferIds } }, select: { id: true, txnNo: true } }) : [],
    supplierIds.length ? db.contact.findMany({ where: { businessId: opts.businessId, id: { in: supplierIds } }, select: { id: true, name: true } }) : [],
  ]);

  const nameOf = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  const noOf = (rows: { id: string; txnNo: string }[]) => new Map(rows.map((r) => [r.id, r.txnNo]));
  const staff = nameOf(users);
  const branchName = nameOf(branches);
  const voucher = new Map<string, string>([
    ...noOf(purchases),
    ...noOf(sales),
    ...repairs.map((r) => [r.id, r.jobNo] as const),
    ...noOf(counts),
    ...noOf(transfers),
  ]);
  const purchaseNumbers = noOf(purchases);
  const serialOf = new Map(serials.map((s) => [s.id, s]));
  const supplierName = nameOf(suppliers);
  const referenceOf = (refType: string | null, refId: string | null) => {
    if (!refId) return null;
    if (refType === "ItemSerial") {
      const serial = serialOf.get(refId);
      if (!serial) return null;
      return (serial.purchaseId && voucher.get(serial.purchaseId)) || serial.imei;
    }
    return voucher.get(refId) ?? null;
  };

  const purchaseReference = (refType: string | null, refId: string | null) => {
    if (!refId) return undefined;
    const purchaseId = refType === "ItemSerial" ? serialOf.get(refId)?.purchaseId
      : REF_GROUP[refType ?? ""] === "purchase" ? refId : undefined;
    return purchaseId && purchaseNumbers.has(purchaseId) ? purchaseId : undefined;
  };

  const ledger = [...movements]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((m) => toLedgerRow({
      id: m.id,
      type: m.type,
      quantity: m.quantity,
      qtyAfter: m.qtyAfter,
      createdAt: m.createdAt,
      notes: m.notes,
      branchName: branchName.get(m.branchId) ?? null,
      staffName: staff.get(m.createdById) ?? null,
      reference: referenceOf(m.refType, m.refId),
      purchaseId: purchaseReference(m.refType, m.refId),
    }));

  const priceHistory = [...lines]
    .sort((a, b) => b.purchase.date.localeCompare(a.purchase.date) || b.purchase.createdAt.getTime() - a.purchase.createdAt.getTime() || b.id.localeCompare(a.id))
    .map((l) => toPriceRow({
      id: l.id,
      date: l.purchase.date,
      supplierName: l.purchase.supplierId ? supplierName.get(l.purchase.supplierId) ?? null : null,
      unitCost: l.unitCost,
      quantity: l.quantity,
      txnNo: l.purchase.txnNo,
      cancelled: l.purchase.status === "CANCELLED",
    }, opts.seeCost));

  return {
    item: {
      id: item.id,
      name: item.name,
      sku: item.sku,
      barcode: item.barcode,
      category: item.category?.name ?? null,
      unit: item.unit?.name ?? null,
      costPrice: opts.seeCost ? item.costPrice : 0n,
      sellingPrice: item.sellingPrice,
      trackStock: item.trackStock,
      totalQty: levels.reduce((sum, l) => sum + l.quantity, 0),
    },
    ledger,
    priceHistory,
  };
}
