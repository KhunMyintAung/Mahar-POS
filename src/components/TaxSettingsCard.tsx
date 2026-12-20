"use client";

import { useEffect, useState } from "react";
import { Percent } from "lucide-react";
import { api } from "@/lib/client";
import { Button, Card, CardTitle, DetailsToggle, Input, Segmented, Switch, useToast } from "@/components/ui";
import {
  DEFAULT_TAX_SETTINGS,
  TAX_SETTINGS_KEY,
  parseTaxSettings,
  type TaxMode,
} from "@/lib/tax";

/** Settings → Shop: အခွန် (sales tax). When on, the till offers it on every sale
 *  (default on, can be turned off per sale); the rate, receipt name and whether
 *  prices already include it are set here. */
export function TaxSettingsCard() {
  const [enabled, setEnabled] = useState(DEFAULT_TAX_SETTINGS.enabled);
  // Kept as text so a half-typed rate ("2.") is not fought by the input.
  const [rate, setRate] = useState(String(DEFAULT_TAX_SETTINGS.rate));
  const [name, setName] = useState(DEFAULT_TAX_SETTINGS.name);
  const [mode, setMode] = useState<TaxMode>(DEFAULT_TAX_SETTINGS.mode);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();

  useEffect(() => {
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${TAX_SETTINGS_KEY}`)
      .then((d) => {
        const tax = parseTaxSettings(d.settings?.[TAX_SETTINGS_KEY]);
        setEnabled(tax.enabled);
        setRate(String(tax.rate));
        setName(tax.name);
        setMode(tax.mode);
        setLoaded(true);
      })
      .catch((e) => push(e instanceof Error ? e.message : "Failed", "error"));
  }, [push]);

  async function save() {
    const rateValue = Number(rate.replace(/,/g, ""));
    if (!Number.isFinite(rateValue) || rateValue < 0 || rateValue > 100) {
      push("အခွန်နှုန်းကို 0 မှ 100 အတွင်း ထည့်ပါ", "error");
      return;
    }
    setBusy(true);
    try {
      await api("/api/v1/settings", {
        method: "PUT",
        body: {
          key: TAX_SETTINGS_KEY,
          value: {
            enabled,
            rate: rateValue,
            name: name.trim() || DEFAULT_TAX_SETTINGS.name,
            mode,
          },
        },
      });
      push("အခွန် ဆက်တင် သိမ်းပြီး");
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="space-y-2">
        <div data-no-i18n>
          <CardTitle icon={Percent} title="အခွန်" />
        </div>
        {/* Outside data-no-i18n so the Details label itself translates; the
            Burmese explanation is marked so it is left exactly as written. */}
        <DetailsToggle>
          <p data-no-i18n>အရောင်းတိုင်းတွင် အခွန်ထည့်နိုင်သည်။ အရောင်းတစ်ခုချင်းစီတွင် ပိတ်ထားနိုင်သည်။</p>
        </DetailsToggle>
        <div data-no-i18n className="space-y-2.5">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <span className="text-sm font-medium text-gray-700 dark:text-zinc-200">အခွန် ဖွင့်မည်</span>
            <Switch on={enabled} label="အခွန် ဖွင့်မည်" disabled={!loaded || busy} onChange={setEnabled} />
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Input
              label="အခွန်နှုန်း (%)"
              value={rate}
              inputMode="decimal"
              disabled={!loaded || busy}
              onChange={(e) => setRate(e.target.value)}
            />
            <Input
              label="အခွန်အမည်"
              value={name}
              maxLength={40}
              disabled={!loaded || busy}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="min-w-0">
            <span className="mb-1 block text-sm font-medium leading-snug text-gray-700 dark:text-zinc-300">အခွန်တွက်နည်း</span>
            <Segmented<TaxMode>
              ariaLabel="အခွန်တွက်နည်း"
              value={mode}
              options={[
                { value: "EXCLUSIVE", label: "ဈေးနှုန်းအပြင် ထပ်ပေါင်းမည်", disabled: !loaded || busy },
                { value: "INCLUSIVE", label: "ဈေးနှုန်းထဲ ပါပြီး", disabled: !loaded || busy },
              ]}
              onChange={setMode}
            />
          </div>
          <Button size="sm" disabled={!loaded || busy} onClick={save}>
            {busy ? "သိမ်းနေသည်…" : "သိမ်းမည်"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
