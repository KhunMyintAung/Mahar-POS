"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";

export interface PickedPart { id: string; name: string; costPrice: string }

interface Hit extends PickedPart {
  trackSerial?: boolean; trackStock?: boolean;
  stockLevels: { branchId: string; quantity: number }[];
}

/** Choose a spare part from stock for this repair. Choosing only puts it on the form; the
 *  stock goes down when Mark as paid is pressed, so a part chosen by mistake can be voided
 *  from the form first. `picked` counts what is already on the form, per item. */
export function RepairPartPicker({ branchId, picked, onPick }: {
  branchId?: string;
  picked: Record<string, number>;
  onPick: (part: PickedPart) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);

  useEffect(() => {
    const term = q.trim();
    const t = setTimeout(() => {
      if (term.length < 2) { setHits([]); return; }
      api<{ items: Hit[] }>(`/api/v1/items?q=${encodeURIComponent(term)}`)
        // Phones go out with their IMEI from the Items page; parts here are counted ones.
        .then((d) => setHits(d.items.filter((it) => !it.trackSerial && it.trackStock !== false).slice(0, 6)))
        .catch(() => setHits([]));
    }, term.length < 2 ? 0 : 250);
    return () => clearTimeout(t);
  }, [q]);

  const stockOf = (it: Hit) =>
    it.stockLevels.filter((l) => !branchId || l.branchId === branchId).reduce((n, l) => n + l.quantity, 0) - (picked[it.id] ?? 0);

  return (
    <div className="space-y-1">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Part from stock (LCD, battery…)"
        aria-label="Part from stock"
        className="h-9 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm focus:border-brand-500 focus:outline-none dark:border-zinc-600 dark:bg-night-850"
      />
      {hits.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-sm dark:divide-night-800 dark:border-night-700">
          {hits.map((it) => {
            const left = stockOf(it);
            return (
              <li key={it.id}>
                <button type="button" disabled={left <= 0}
                  onClick={() => { onPick({ id: it.id, name: it.name, costPrice: it.costPrice }); setQ(""); setHits([]); }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-gray-50 disabled:opacity-50 dark:hover:bg-night-800">
                  <span className="min-w-0 flex-1 truncate">{it.name}</span>
                  <span className="text-xs text-gray-500 dark:text-zinc-400">{`${left} left`}</span>
                  <span className="w-20 text-right text-xs tabular-nums">{fmtMoney(it.costPrice)}</span>
                  <Plus size={14} className="text-brand-600 dark:text-brand-400" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
