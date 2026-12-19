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
  { id: "rawbt", title: "RawBT (Bluetooth printer)", body: "On an Android phone, Print sends a picture of the preview to RawBT. Pair the printer in RawBT once. The picture is the slip, including the logo and Myanmar." },
  { id: "share", title: "Share to another app", body: "Print shares a picture of the preview, so a Bluetooth print app can take the same slip. This is also how an iPhone prints." },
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
          <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">
            On a phone, Print sends a picture of the slip preview to a Bluetooth print app. A computer keeps the usual print window. You can turn this on here and print from the phone later.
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
              setting.app === app.id && setting.enabled ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20" : "border-gray-200 dark:border-night-700",
            )}
          >
            <div className="text-sm font-semibold">{app.title}</div>
            <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">{app.body}</p>
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500 dark:text-zinc-400">
        On Android, RawBT is the usual free app. Install it and pair the printer there. The slip it receives is a picture of the preview, at 80mm, because the M810 text fonts are ASCII only. On an iPhone, Print shares that same picture: open it in a Bluetooth printer app and print the picture to the M810. Safari cannot open the printer itself; a one-tap connection would need a native app. A computer still uses the print window. When Cloud Print is on for that phone, the slip still goes to the counter printer.
      </p>
      <Button variant="secondary" disabled={!setting.enabled} onClick={testPrint}>
        <Printer size={16} className="mr-1 inline" />Test with print app
      </Button>
    </Card>
  );
}
