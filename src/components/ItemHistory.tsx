"use client";

import { useState } from "react";
import Link from "next/link";
import { fmtBusinessDay, fmtDateTime, fmtMoney } from "@/lib/format";
import type { LedgerKind, LedgerRow, PriceRow } from "@/lib/itemHistory";
import { Badge, Card, Empty, Table, cn } from "@/components/ui";
import { Paginated } from "@/components/Pager";
import { PageHeader } from "@/components/PageHeader";

export interface ItemHistoryData {
  item: {
    id: string;
    name: string;
    sku: string;
    barcode: string | null;
    category: string | null;
    unit: string | null;
    costPrice: string;
    sellingPrice: string;
    trackStock: boolean;
    totalQty: number;
  };
  ledger: LedgerRow[];
  priceHistory: PriceRow[];
}

const TABS = [
  ["ledger", "Stock Movement History"],
  ["prices", "Price History"],
] as const;

/** Item Detail: stock ledger and the price paid each time the item was purchased. */
export function ItemHistory({ data, showCost, canViewPurchase = false, initialTab = "ledger" }: {
  data: ItemHistoryData;
  showCost: boolean;
  canViewPurchase?: boolean;
  initialTab?: "ledger" | "prices";
}) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>(initialTab);
  const item = data.item;
  const lastPurchasePrice = data.priceHistory.find((row) => !row.cancelled)?.unitCost ?? item.costPrice;
  const branches = [...new Set(data.ledger.map((row) => row.branchName).filter((name): name is string => Boolean(name)))];
  const showBranch = branches.length > 1;

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <PageHeader title={<>{item.name}</>}>
        <Link href="/items" className="text-sm font-medium text-brand-600 dark:text-brand-400 hover:underline">Items</Link>
      </PageHeader>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500 dark:text-zinc-400">
        <span>{`SKU ${item.sku}`}</span>
        {item.barcode && <span>{`Barcode ${item.barcode}`}</span>}
        {item.category && <span>{item.category}</span>}
        {item.unit && <span>{item.unit}</span>}
        <span>
          <span>Stock</span>{" "}
          <b className="tabular-nums text-gray-800 dark:text-zinc-200">{item.trackStock ? item.totalQty.toLocaleString("en-US") : "Unlimited"}</b>
        </span>
        {showCost && <span><span>Last purchase price</span> {fmtMoney(lastPurchasePrice)}</span>}
        <span><span>Selling price</span> {fmtMoney(item.sellingPrice)}</span>
      </p>

      <div role="tablist" className="flex w-full gap-1 rounded-lg bg-gray-100 p-0.5 dark:bg-night-800 sm:w-auto">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn("flex-1 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium sm:flex-none sm:py-1", tab === key ? "bg-white shadow dark:bg-night-750" : "text-gray-500 dark:text-zinc-400")}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "ledger" ? (
        <LedgerTable rows={data.ledger} trackStock={item.trackStock} showBranch={showBranch} canViewPurchase={canViewPurchase} />
      ) : (
        <PriceTable rows={data.priceHistory} showCost={showCost} />
      )}
    </div>
  );
}

function LedgerTable({ rows, trackStock, showBranch, canViewPurchase }: { rows: LedgerRow[]; trackStock: boolean; showBranch: boolean; canViewPurchase: boolean }) {
  const [kind, setKind] = useState<LedgerKind | "ALL">("ALL");
  const kinds = [...new Set(rows.map((row) => row.kind))];
  const shown = kind === "ALL" ? rows : rows.filter((row) => row.kind === kind);
  const headers = ["Date & time", "Type", "Quantity change", ...(showBranch ? ["Branch"] : []), "Balance after", "Reference", "Staff"];
  const balanceAt = showBranch ? 4 : 3;

  if (!trackStock && rows.length === 0) {
    return <Card><Empty message="This item is not stock-counted, so nothing is logged." /></Card>;
  }
  return (
    <div className="space-y-3">
      {kinds.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(["ALL", ...kinds] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setKind(key)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium",
                kind === key ? "border-brand-600 bg-brand-600 text-white" : "border-gray-200 bg-white text-gray-700 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200",
              )}
            >
              {key === "ALL" ? "All" : rows.find((row) => row.kind === key)?.kindLabel}
              <span className={cn("rounded-full px-1.5 text-xs", kind === key ? "bg-white/20" : "bg-gray-100 dark:bg-night-800")}>
                {key === "ALL" ? rows.length : rows.filter((row) => row.kind === key).length}
              </span>
            </button>
          ))}
        </div>
      )}
      {shown.length === 0 ? <Card><Empty message="No stock movements yet" /></Card> : (
        <Paginated rows={shown} resetKey={kind}>{(page) => (
          <Table headers={headers} rightAlign={[2, balanceAt]}>
            {page.map((row) => (
              <tr key={row.id}>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-500 dark:text-zinc-400">{fmtDateTime(row.createdAt)}</td>
                <td className="px-3 py-2 text-sm">
                  <div>{row.kindLabel}</div>
                  {row.detail && <div className="text-xs text-gray-500 dark:text-zinc-400">{row.detail}</div>}
                </td>
                <td className={cn("px-3 py-2 text-right font-medium tabular-nums", row.quantity > 0 ? "text-green-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>{row.quantityChange}</td>
                {showBranch && <td className="px-3 py-2 text-xs text-gray-500 dark:text-zinc-400">{row.branchName ?? "—"}</td>}
                <td className="px-3 py-2 text-right font-medium tabular-nums">{row.balanceAfter}</td>
                <td className="px-3 py-2 text-sm">
                  {row.purchaseId && row.reference && canViewPurchase ? (
                    <Link href={`/purchases?purchase=${encodeURIComponent(row.purchaseId)}`} className="font-medium text-brand-600 hover:underline dark:text-brand-300">{row.reference}</Link>
                  ) : <div>{row.reference ?? "—"}</div>}
                  {row.notes && <div className="text-xs text-gray-500 dark:text-zinc-400">{row.notes}</div>}
                </td>
                <td className="px-3 py-2 text-sm">{row.staffName ?? "—"}</td>
              </tr>
            ))}
          </Table>
        )}</Paginated>
      )}
      {showBranch && <p className="text-xs text-gray-500 dark:text-zinc-400">Balance after is the stock left at that branch.</p>}
    </div>
  );
}

function PriceTable({ rows, showCost }: { rows: PriceRow[]; showCost: boolean }) {
  if (rows.length === 0) return <Card><Empty message="No purchases yet" /></Card>;
  const headers = ["Purchase date", "Supplier", ...(showCost ? ["Unit cost"] : []), "Quantity purchased"];
  return (
    <Paginated rows={rows}>{(page) => (
      <Table headers={headers} rightAlign={showCost ? [2, 3] : [2]}>
        {page.map((row) => (
          <tr key={row.id}>
            <td className="whitespace-nowrap px-3 py-2 text-sm">
              <div>{fmtBusinessDay(row.date)}</div>
              {row.txnNo && (
                <div className="text-xs text-gray-500 dark:text-zinc-400">
                  {row.txnNo}
                  {row.cancelled && <span className="ml-1"><Badge status="CANCELLED" /></span>}
                </div>
              )}
            </td>
            <td className="px-3 py-2 text-sm">{row.supplierName ?? "—"}</td>
            {showCost && (
              <td className="px-3 py-2 text-right tabular-nums">
                {row.unitCost == null ? "—" : BigInt(row.unitCost) === 0n ? "FOC" : fmtMoney(row.unitCost)}
              </td>
            )}
            <td className="px-3 py-2 text-right font-medium tabular-nums">{row.quantity}</td>
          </tr>
        ))}
      </Table>
    )}</Paginated>
  );
}
