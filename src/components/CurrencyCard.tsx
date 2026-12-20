"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Coins } from "lucide-react";
import { Card, CardTitle, DetailsToggle, Segmented, useToast } from "@/components/ui";
import { CURRENCIES, type Currency } from "@/lib/currency";

const NAMES: Record<Currency, string> = { MMK: "Myanmar Kyat", USD: "US Dollar", THB: "Thai Baht" };

/** Settings → Business profile: the shop's main currency. Reports, totals and the till count
 *  in it. It can change only while nothing has been recorded, so old amounts never change
 *  their meaning. Owner only (Settings). */
export function CurrencyCard({ onSaved }: { onSaved?: () => void }) {
  const [state, setState] = useState<{ currency: Currency; canChange: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();

  useEffect(() => {
    api<{ currency: Currency; canChange: boolean }>("/api/v1/settings/currency")
      .then(setState)
      .catch((e) => push(e.message, "error"));
  }, [push]);

  async function choose(currency: Currency) {
    if (!state || busy || !state.canChange || currency === state.currency) return;
    setBusy(true);
    try {
      const next = await api<{ currency: Currency; canChange: boolean }>("/api/v1/settings/currency", { method: "PUT", body: { currency } });
      setState(next);
      push("Saved");
      onSaved?.();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-2.5">
      <CardTitle icon={Coins} title="Main currency" />
      {!state ? <p className="text-sm text-gray-500 dark:text-zinc-400">Loading…</p> : <>
        <Segmented<Currency>
          ariaLabel="Main currency"
          value={state.currency}
          // data-no-i18n on the code: a currency's own code, not "the shop's currency" to be swapped in.
          // The picked currency stays undimmed when it is fixed; choose() ignores picking it again.
          options={CURRENCIES.map((c) => ({
            value: c,
            label: <span data-no-i18n>{c}</span>,
            disabled: busy || (!state.canChange && c !== state.currency),
          }))}
          onChange={(currency) => void choose(currency)}
        />
        <DetailsToggle>
          {CURRENCIES.map((c) => (
            <p key={c}>
              <strong data-no-i18n className="font-semibold text-gray-700 dark:text-zinc-200">{c}</strong>
              {" — "}
              {NAMES[c]}
            </p>
          ))}
          <p>
            {state.canChange
              ? "Reports, totals and the till count in this currency. It can change only until the first money is recorded."
              : "Money has been recorded, so the main currency is fixed. Add a wallet in another currency to hold that money on its own."}
          </p>
        </DetailsToggle>
      </>}
    </Card>
  );
}
