"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Button, Card, CardTitle, DetailsToggle, Switch, cn, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import { printRepairVoucher } from "@/lib/slipPrint";
import { shopAddressLine } from "@/lib/shopAddress";
import { cloudPrintActive } from "@/lib/cloudPrintSend";
import { thirdPartyPrintActive } from "@/lib/thirdPartyPrintSend";
import {
  printerLinkStatus, repairAutoPrint, repairTestSlip, setRepairAutoPrint,
  type PrintProbe, type PrinterPath,
} from "@/lib/repairPrint";

function printerPath(): PrinterPath {
  if (cloudPrintActive()) return "cloud";
  if (thirdPartyPrintActive()) return "print-app";
  return "browser";
}

/** Settings → Printing, for a repair shop: print the intake slip on its own, and try the printer. */
export function RepairPrintCard() {
  const [auto, setAuto] = useState(false);
  const [online, setOnline] = useState(true);
  const [path, setPath] = useState<PrinterPath>("browser");
  const [lastTest, setLastTest] = useState<PrintProbe>(null);
  const { me } = useAuth();
  const { push } = useToast();
  const link = printerLinkStatus({ path, online, lastTest });

  useEffect(() => {
    const read = () => {
      setAuto(repairAutoPrint());
      setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
      setPath(printerPath());
    };
    read();
    const timer = window.setInterval(read, 2000);
    window.addEventListener("online", read);
    window.addEventListener("offline", read);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", read);
      window.removeEventListener("offline", read);
    };
  }, []);

  function toggle(on: boolean) {
    setRepairAutoPrint(on);
    setAuto(on);
    push(on ? "A saved repair prints its slip" : "A saved repair does not print on its own");
  }

  function testPrint() {
    const shop = me?.business;
    void printRepairVoucher(repairTestSlip({
      name: shop?.name ?? "Mahar Mini POS",
      phone: shop?.phone ?? undefined,
      address: shopAddressLine(shop),
      currency: shop?.currency,
      cashier: me?.user.name,
    })).then((ok) => {
      setLastTest(ok ? "ok" : "failed");
      if (!ok) push("The browser blocked the print window. Allow pop-ups for this site and try again.", "error");
    });
  }

  return (
    <Card className="space-y-2.5">
      <CardTitle icon={Printer} title="Repair print" />
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-gray-200 px-2.5 py-2 dark:border-night-700">
        <div className="text-sm font-semibold">Auto print</div>
        <Switch on={auto} onChange={toggle} label="Auto print" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <span className={cn(
            "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
            link.state === "connected"
              ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"
              : "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
          )}>
            {link.state === "connected" ? "Connected" : "Disconnected"}
          </span>
          <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">{link.detail}</p>
        </div>
        <Button variant="secondary" onClick={testPrint}>
          <Printer size={16} className="mr-1 inline" />Test print
        </Button>
      </div>
      <DetailsToggle>
        <p>The slip printed when a phone is taken in. It still uses the roll printer above.</p>
        <p>After a repair is taken in, print the slip on its own.</p>
      </DetailsToggle>
    </Card>
  );
}
