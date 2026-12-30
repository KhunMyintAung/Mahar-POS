/** A typed search looks across every day (and every supplier), so an old
 * voucher such as PUR-000011 is found from the Purchases list whatever day
 * the picker is showing — the same rule Sale History already follows. */
export function purchaseSearchTerm(query: string): string {
  return query.trim();
}

export interface SearchablePurchase {
  txnNo: string;
  supplierName?: string | null;
  reference?: string | null;
  lines: { item: { name: string } }[];
}

/** Client-side match used while the server search is on its way: voucher
 * number, supplier, reference or an item on the voucher. */
export function purchaseMatchesQuery(purchase: SearchablePurchase, query: string): boolean {
  const q = purchaseSearchTerm(query).toLowerCase();
  if (!q) return true;
  return purchase.txnNo.toLowerCase().includes(q)
    || (purchase.supplierName ?? "").toLowerCase().includes(q)
    || (purchase.reference ?? "").toLowerCase().includes(q)
    || purchase.lines.some((line) => line.item.name.toLowerCase().includes(q));
}
