"use client";

import { Trash2 } from "lucide-react";
import { fmtMoney } from "@/lib/format";
import { useCurrency } from "@/components/AppShell";
import {
  costLineError, linesTotalMinor, newCostItemId, type CostDraft,
} from "@/lib/repairCostItems";

/** The parts and other charges on a repair. Each one is its own line: adding the next
 *  keeps the ones already there, and any line can be edited or removed. */
export function RepairCostLines({ lines, onChange }: {
  lines: CostDraft[];
  onChange: (lines: CostDraft[]) => void;
}) {
  const currency = useCurrency();
  const problem = costLineError(lines);
  function patch(id: string, next: Partial<CostDraft>) {
    onChange(lines.map((line) => line.id === id ? { ...line, ...next, pending: true } : line));
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-gray-700 dark:text-zinc-300">Repair cost</span>
        <button
          type="button"
          onClick={() => onChange([...lines, { id: newCostItemId(), name: "", amount: "", pending: true }])}
          className="text-sm font-medium text-brand-600 dark:text-brand-400 hover:underline"
        >
          Add cost item
        </button>
      </div>
      {lines.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 px-3 py-3 text-center text-xs text-gray-500 dark:text-zinc-400 dark:border-night-700">
          No cost items yet. Add each part on its own line.
        </p>
      ) : (
        <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-night-800 dark:border-night-700">
          {lines.map((line) => (
            <div key={line.id} className="flex items-center gap-2 px-2 py-1.5">
              <div className="min-w-0 flex-1">
                <input
                  value={line.name}
                  aria-label="Cost item name"
                  placeholder="Part name, e.g. LCD"
                  readOnly={Boolean(line.itemId)}
                  onChange={(e) => patch(line.id, { name: e.target.value })}
                  className="w-full bg-transparent text-sm outline-none"
                />
                {line.itemId && <div className="text-[11px] text-amber-600 dark:text-amber-400">From stock · taken out when marked as paid</div>}
              </div>
              <input
                value={line.amount}
                aria-label="Cost item amount"
                inputMode="decimal"
                placeholder="0"
                onChange={(e) => patch(line.id, { amount: e.target.value })}
                className="w-24 rounded border border-gray-200 bg-transparent px-2 py-1 text-right text-sm tabular-nums dark:border-night-700"
              />
              {line.itemId ? (
                // Picked by mistake: off the form, and the stock was never touched.
                <button
                  type="button"
                  onClick={() => onChange(lines.filter((other) => other.id !== line.id))}
                  className="rounded px-2 py-1 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950"
                >
                  Void
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Remove cost item"
                  onClick={() => onChange(lines.filter((other) => other.id !== line.id))}
                  className="p-1 text-gray-400 dark:text-zinc-500 hover:text-red-500"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {lines.length > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-gray-500 dark:text-zinc-400">Total cost</span>
          <b className="tabular-nums">{fmtMoney(linesTotalMinor(lines).toString(), currency)}</b>
        </div>
      )}
      {problem && <p className="text-xs text-red-600 dark:text-red-400">{problem}</p>}
    </div>
  );
}
