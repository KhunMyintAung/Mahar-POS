"use client";

import { use, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { ItemHistory, type ItemHistoryData } from "@/components/ItemHistory";
import { Empty, Spinner } from "@/components/ui";
import { useAuth } from "@/components/AppShell";

/** One item: its stock ledger and the price paid on each purchase. */
export default function ItemDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { hasPerm } = useAuth();
  const showCost = hasPerm("report.view") || hasPerm("item.manage");
  const [data, setData] = useState<ItemHistoryData | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<ItemHistoryData>(`/api/v1/items/${id}/history`)
      .then((row) => { setData(row); setError(""); })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load this item"));
  }, [id]);
  useEffect(load, [load]);

  if (error) return <Empty message={error} />;
  if (!data) return <Spinner />;
  return <ItemHistory data={data} showCost={showCost} canViewPurchase={hasPerm("purchase.view")} />;
}
