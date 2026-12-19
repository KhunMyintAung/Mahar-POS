"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Button, Card, CardTitle, Select, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import { printSaleReceipt } from "@/lib/slipPrint";
import { forgetLegacyPaperWidth } from "@/lib/printSettings";
import { getDocumentPaper, setDocumentPaper, type DocumentPaper } from "@/lib/documentPaper";
import { cloudPrintOnThisPhone, isPhoneDevice, setCloudPrintOnThisPhone } from "@/lib/cloudPrintSend";
import Link from "next/link";

/** Settings → Printing. The receipt roll is 80mm. Invoices and quotations can use A5. */
export function PrinterPaperCard() {
  const [documentPaper, setDocument] = useState<DocumentPaper>("roll");
  // Cloud print: whether this is a phone, and whether it sends slips to the counter printer.
  const [phone, setPhone] = useState(false);
  const [cloudOn, setCloudOn] = useState(true);
  const { me, hasPerm } = useAuth();
  const { push } = useToast();
  const cloudShop = me?.cloudPrint ?? false;

  // Read after mount: the choice lives in this browser, which the server cannot see.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      forgetLegacyPaperWidth();
      setDocument(getDocumentPaper());
      setPhone(isPhoneDevice());
      setCloudOn(cloudPrintOnThisPhone());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function toggleCloud() {
    const next = !cloudOn;
    setCloudPrintOnThisPhone(next);
    setCloudOn(next);
    push(next ? "Slips go to the counter printer" : "Slips print on this phone's own printer");
  }

  function chooseDocument(next: DocumentPaper) {
    setDocumentPaper(next);
    setDocument(next);
    push(next === "a5" ? "A5 invoice paper. The roll printer is unchanged." : "Invoices use the receipt roll");
  }

  return (
    <Card className="space-y-3">
      <CardTitle icon={Printer} title="Receipt printer paper" hint="Receipts, vouchers, pay slips and warranty cards print on an 80mm roll." />
      <p className="text-sm text-gray-600 dark:text-zinc-300">The roll is 80mm, for the counter printer and the M810. Slips are drawn at that width.</p>
      <Select label="Invoice and quotation paper" value={documentPaper} onChange={(e) => chooseDocument(e.target.value === "a5" ? "a5" : "roll")}>
        <option value="roll">Receipt roll (80mm)</option>
        <option value="a5">A5 (148mm × 210mm)</option>
      </Select>
      <p className="text-xs text-gray-500 dark:text-zinc-400">Sale invoices and quotations use this paper. A5 is a cut sheet, 148mm × 210mm. The receipt roll stays 80mm.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => {
          printSaleReceipt({
            txnNo: "TEST-0001", at: new Date().toISOString(),
            shopName: me?.business?.name ?? "Mahar Mini POS", shopLogo: me?.business?.logoUrl ?? undefined,
            shopPhone: me?.business?.phone ?? undefined, shopAddress: me?.business?.address ?? undefined,
            currency: me?.business?.currency,
            cashierName: me?.user.name, customerName: undefined,
            lines: [{ name: "Test print · 80mm paper", quantity: 1, unitPrice: 10000 }, { name: "Sample item with a longer name", quantity: 2, unitPrice: 2500 }],
            subtotal: 15000, discount: 0, total: 15000, paid: 15000, change: 0, credit: 0,
          }, null, "roll");
        }}>
          <Printer size={16} className="mr-1 inline" />Test print
        </Button>
        <p className="text-xs text-gray-500 dark:text-zinc-400">In the print window choose the printer and keep Margins on Default and Scale on 100%. Allow pop-ups for this site if the print window does not open.</p>
      </div>

      {cloudShop && phone && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 p-3 dark:border-night-700">
          <div>
            <div className="text-sm font-semibold">Counter printer (Cloud Print)</div>
            <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">
              {cloudOn
                ? "On: Print sends the slip to the shop's XP-80C (80mm). ဖုန်းကနေ Print နှိပ်ရင် ဆိုင်ရဲ့ printer ကနေ ထွက်ပါမယ်။"
                : "Off: slips print on this phone's own printer, at the paper size above."}
            </p>
          </div>
          <Button variant={cloudOn ? "primary" : "secondary"} onClick={toggleCloud}>{cloudOn ? "On" : "Off"}</Button>
        </div>
      )}
      {cloudShop && !phone && hasPerm("settings.manage") && (
        <p className="text-xs text-gray-500 dark:text-zinc-400">
          Phones print on the counter printer through the <Link href="/print-station" className="font-medium text-brand-600 dark:text-brand-400 hover:underline">print station</Link>. Keep it open on the PC the printer is attached to.
        </p>
      )}

    </Card>
  );
}
