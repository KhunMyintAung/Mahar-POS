"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { api } from "@/lib/client";
import { Button, Card, cn, useToast } from "@/components/ui";
import { useAuth, useCurrency } from "@/components/AppShell";
import { printSaleReceipt } from "@/lib/slipPrint";
import {
  DEFAULT_THIRD_PARTY_PRINT, parseThirdPartyPrint, THIRD_PARTY_PRINT_KEY, type ThirdPartyApp, type ThirdPartyPrintSetting,
} from "@/lib/thirdPartyPrint";
import { setThirdPartyPrintState } from "@/lib/thirdPartyPrintSend";

const APPS: { id: ThirdPartyApp; title: string; body: string }[] = [
  { id: "rawbt", title: "RawBT (Bluetooth printer)", body: "On a phone, Print opens RawBT, the usual free Bluetooth print app. Pair the printer in RawBT once." },
  { id: "share", title: "Share to another app", body: "On a phone, Print opens the Android share sheet, so any ESC/POS or Bluetooth print app can take the slip." },
];

/** Settings → Printing, for every shop: a phone can hand slips to a print app. */
export function ThirdPartyPrintCard() {
  const [setting, setSetting] = useState<ThirdPartyPrintSetting | null>(null);
  const [busy, setBusy] = useState(false);
  const { me } = useAuth();
  const currency = useCurrency();
  const { push } = useToast();

  useEffect(() => {
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${THIRD_PARTY_PRINT_KEY}`)
      .then((d) => {
        const next = parseThirdPartyPrint(d.settings[THIRD_PARTY_PRINT_KEY] ?? DEFAULT_THIRD_PARTY_PRINT);
        setSetting(next);
        setThirdPartyPrintState(next);
      })
      .catch((e) => push(e.message, "error"));
  }, [push]);

  async function save(next: ThirdPartyPrintSetting) {
    if (!setting || busy) return;
    const prev = setting;
    setSetting(next);
    setThirdPartyPrintState(next);
    setBusy(true);
    try {
      await api("/api/v1/settings", { method: "PUT", body: { key: THIRD_PARTY_PRINT_KEY, value: next } });
      push("Saved");
    } catch (e) {
      setSetting(prev);
      setThirdPartyPrintState(prev);
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  function testPrint() {
    if (!setting?.enabled) {
      push("Turn the print app on first", "error");
      return;
    }
    // Same choice as Print: a phone uses the app (unless Cloud Print is on); a computer
    // opens the print window it already used.
    setThirdPartyPrintState(setting);
    printSaleReceipt({
      txnNo: "TEST-0001", at: new Date().toISOString(),
      shopName: me?.business?.name ?? "Mahar Mini POS",
      currency,
      shopPhone: me?.business?.phone ?? undefined,
      shopAddress: me?.business?.address ?? undefined,
      cashierName: me?.user.name,
      lines: [{ name: "Test print", quantity: 1, unitPrice: 1000 }],
      subtotal: 1000, discount: 0, total: 1000, paid: 1000, change: 0, credit: 0,
    });
  }

  if (!setting) return null;
  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Third-party print app</h3>
          <p className="mt-1 text-xs text-gray-500">
            On a phone, Print can hand the slip to a Bluetooth print app. A computer keeps the usual print window. You can turn this on here and print from the phone later.
          </p>
        </div>
        <Button variant={setting.enabled ? "primary" : "secondary"} disabled={busy} onClick={() => void save({ ...setting, enabled: !setting.enabled })}>
          {setting.enabled ? "On" : "Off"}
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {APPS.map((app) => (
          <button
            key={app.id}
            type="button"
            disabled={busy || !setting.enabled}
            onClick={() => void save({ ...setting, app: app.id })}
            className={cn(
              "rounded-lg border p-3 text-left disabled:opacity-50",
              setting.app === app.id && setting.enabled ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20" : "border-gray-200 dark:border-gray-700",
            )}
          >
            <div className="text-sm font-semibold">{app.title}</div>
            <p className="mt-1 text-xs text-gray-500">{app.body}</p>
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500">
        RawBT is the usual free app. Install it on the phone and pair the printer there. A computer still uses the print window. This site cannot talk to a Bluetooth printer itself, so a phone sends the slip with a link or the share sheet. When Cloud Print is on for that phone, the slip still goes to the counter printer.
      </p>
      <Button variant="secondary" disabled={!setting.enabled} onClick={testPrint}>
        <Printer size={16} className="mr-1 inline" />Test with print app
      </Button>
    </Card>
  );
}
