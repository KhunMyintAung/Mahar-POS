import { MOVEMENT_LABELS } from "@/lib/stockReasons";

/** The five kinds an item's stock ledger shows. Finer reasons (a count, damage, a branch
 *  transfer, a sale put back) stay on the row as detail; the kind is what the list groups by. */
export type LedgerKind = "Purchase" | "Sale" | "Repair" | "Adjust" | "Return";

const KIND_LABEL: Record<LedgerKind, string> = {
  Purchase: "Purchase",
  Sale: "Sale",
  Repair: "Used for repair",
  Adjust: "Adjustment",
  Return: "Return",
};

/** Which ledger kind a stored movement type belongs to. Anything not named here is a
 *  correction of the count (a stocktake, a transfer, an import, damage). */
export function ledgerKind(type: string): LedgerKind {
  switch (type) {
    case "PURCHASE":
    case "TRADE_IN":
      return "Purchase";
    case "SALE":
      return "Sale";
    case "REPAIR_USE":
      return "Repair";
    case "RETURN_IN":
    case "RETURN_OUT":
    case "SALE_RETURN":
    case "PURCHASE_RETURN":
      return "Return";
    default:
      return "Adjust";
  }
}

export function ledgerKindLabel(kind: LedgerKind): string {
  return KIND_LABEL[kind];
}

/** The movements-list name, when it says more than the kind ("Damaged" under Adjustment). */
export function movementDetail(type: string, kind: LedgerKind): string | null {
  const label = MOVEMENT_LABELS[type] ?? type.replace(/_/g, " ");
  return label === KIND_LABEL[kind] ? null : label;
}

/** Signed change as the ledger prints it: +10 in, -1 out. */
export function formatQtyChange(quantity: number): string {
  return quantity > 0 ? `+${quantity}` : String(quantity);
}

export interface LedgerSource {
  id: string;
  type: string;
  quantity: number;
  qtyAfter: number;
  createdAt: Date | string;
  notes?: string | null;
  branchName?: string | null;
  staffName?: string | null;
  reference?: string | null;
  purchaseId?: string;
}

export interface LedgerRow {
  id: string;
  createdAt: string;
  kind: LedgerKind;
  kindLabel: string;
  detail: string | null;
  quantity: number;
  quantityChange: string;
  balanceAfter: number;
  branchName: string | null;
  reference: string | null;
  purchaseId?: string;
  staffName: string | null;
  notes: string | null;
}

export function toLedgerRow(source: LedgerSource): LedgerRow {
  const kind = ledgerKind(source.type);
  const createdAt = source.createdAt instanceof Date ? source.createdAt.toISOString() : source.createdAt;
  return {
    id: source.id,
    ...(source.purchaseId ? { purchaseId: source.purchaseId } : {}),
    createdAt,
    kind,
    kindLabel: ledgerKindLabel(kind),
    detail: movementDetail(source.type, kind),
    quantity: source.quantity,
    quantityChange: formatQtyChange(source.quantity),
    balanceAfter: source.qtyAfter,
    branchName: source.branchName?.trim() || null,
    reference: source.reference?.trim() || null,
    staffName: source.staffName?.trim() || null,
    notes: source.notes?.trim() || null,
  };
}

export interface PriceSource {
  id: string;
  date: string;
  supplierName?: string | null;
  unitCost: bigint;
  quantity: number;
  txnNo?: string | null;
  cancelled?: boolean;
}

export interface PriceRow {
  id: string;
  date: string;
  supplierName: string | null;
  /** Minor units, or null when this viewer is not allowed to see what the shop paid. */
  unitCost: string | null;
  quantity: number;
  txnNo: string | null;
  cancelled: boolean;
}

export function toPriceRow(line: PriceSource, seeCost: boolean): PriceRow {
  return {
    id: line.id,
    date: line.date,
    supplierName: line.supplierName?.trim() || null,
    unitCost: seeCost ? line.unitCost.toString() : null,
    quantity: line.quantity,
    txnNo: line.txnNo?.trim() || null,
    cancelled: Boolean(line.cancelled),
  };
}
