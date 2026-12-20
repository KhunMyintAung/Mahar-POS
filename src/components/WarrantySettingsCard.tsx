"use client";

import { useEffect, useState } from "react";
import { Plus, ShieldCheck, X } from "lucide-react";
import { api } from "@/lib/client";
import { Button, Card, CardTitle, DetailsToggle, useToast } from "@/components/ui";
import {
  DEFAULT_WARRANTY,
  WARRANTY_SETTING,
  parseWarrantySettings,
  type WarrantyOption,
  type WarrantySettings,
} from "@/lib/warranty";

type Row = { label: string; days: string };
const toRows = (options: WarrantyOption[]): Row[] => options.map((o) => ({ label: o.label, days: String(o.days) }));
const toOptions = (rows: Row[]): WarrantyOption[] =>
  rows.filter((r) => r.label.trim()).map((r) => ({ label: r.label.trim(), days: Math.max(0, Math.floor(Number(r.days) || 0)) }));

function OptionList({ title, hint, rows, onChange }: {
  title: string; hint: string; rows: Row[]; onChange: (rows: Row[]) => void;
}) {
  const input = "min-h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm dark:border-night-700 dark:bg-night-800";
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-gray-500 dark:text-zinc-400">{hint}</span>
      </div>
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            className={`${input} min-w-0 flex-1`}
            value={row.label}
            placeholder="1 year warranty"
            onChange={(e) => onChange(rows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))}
          />
          <input
            className={`${input} w-20 text-right tabular-nums`}
            type="number"
            min={0}
            value={row.days}
            aria-label="Days"
            onChange={(e) => onChange(rows.map((r, j) => (j === i ? { ...r, days: e.target.value } : r)))}
          />
          <span className="text-xs text-gray-500 dark:text-zinc-400">days</span>
          <button type="button" aria-label="Remove" className="grid h-9 w-8 shrink-0 place-items-center text-gray-400 dark:text-zinc-500 hover:text-red-500" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X size={16} />
          </button>
        </div>
      ))}
      <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10" onClick={() => onChange([...rows, { label: "", days: "0" }])}>
        <Plus size={14} />Add option
      </button>
    </div>
  );
}

/** Settings → Phone warranty: the choices offered at the till for new and second-hand phones. */
export function WarrantySettingsCard() {
  const [newRows, setNewRows] = useState<Row[] | null>(null);
  const [secondRows, setSecondRows] = useState<Row[]>([]);
  const [newTerms, setNewTerms] = useState("");
  const [secondTerms, setSecondTerms] = useState("");
  const [busy, setBusy] = useState(false);
  const { push } = useToast();

  function fill(s: WarrantySettings) {
    setNewRows(toRows(s.newPhone));
    setSecondRows(toRows(s.secondHand));
    setNewTerms(s.newTerms);
    setSecondTerms(s.secondTerms);
  }

  useEffect(() => {
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${WARRANTY_SETTING}`)
      .then((d) => fill(parseWarrantySettings(d.settings[WARRANTY_SETTING])))
      .catch((e) => push(e.message, "error"));
  }, [push]);

  if (!newRows) return null;

  async function save() {
    setBusy(true);
    try {
      const value: WarrantySettings = {
        newPhone: toOptions(newRows ?? []),
        secondHand: toOptions(secondRows),
        newTerms: newTerms.trim(),
        secondTerms: secondTerms.trim(),
      };
      await api("/api/v1/settings", { method: "PUT", body: { key: WARRANTY_SETTING, value } });
      fill(value);
      push("Settings saved");
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardTitle icon={ShieldCheck} title="Phone warranty" className="mb-2" />
      <div className="grid gap-3 sm:grid-cols-2">
        <OptionList title="New phone" hint="Category: Phone New" rows={newRows} onChange={setNewRows} />
        <OptionList title="Second-hand phone" hint="Category: Phone Second" rows={secondRows} onChange={setSecondRows} />
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {([
          ["Warranty card text — new phone", newTerms, setNewTerms],
          ["Warranty card text — second-hand phone", secondTerms, setSecondTerms],
        ] as const).map(([label, value, set]) => (
          <label key={label} className="block">
            <span className="mb-1 block text-sm font-medium">{label}</span>
            <textarea
              rows={6}
              value={value}
              onChange={(e) => set(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-night-700 dark:bg-night-800"
            />
            <span className="text-xs text-gray-500 dark:text-zinc-400">The first line prints as the heading.</span>
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={save}>Save warranty options</Button>
        <Button variant="secondary" disabled={busy} onClick={() => fill(DEFAULT_WARRANTY)}>Reset to default</Button>
      </div>
      <DetailsToggle className="mt-1">
        <p>
          Offered at the till when a phone is sold. A category with &quot;New&quot; (e.g. Phone New) uses the first list;
          one with &quot;Second&quot; or &quot;Used&quot; (e.g. Phone Second) uses the second. The first option is picked by default.
        </p>
      </DetailsToggle>
    </Card>
  );
}
