"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { Button, Card, CardTitle, Select, cn, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import { printSaleReceipt } from "@/lib/slipPrint";
import { getPaperWidth, setPaperWidth, type PaperWidth } from "@/lib/printSettings";
import { getDocumentPaper, setDocumentPaper, type DocumentPaper } from "@/lib/documentPaper";
import { cloudPrintOnThisPhone, isPhoneDevice, setCloudPrintOnThisPhone } from "@/lib/cloudPrintSend";
import Link from "next/link";

/** Settings → Printing: which roll this device's receipt printer takes, with a test slip
 *  that shows whether the print reaches both edges. */
export function PrinterPaperCard() {
  const [width, setWidth] = useState<PaperWidth>(58);
  const [documentPaper, setDocument] = useState<DocumentPaper>("roll");
  // Cloud print: whether this is a phone, and whether it sends slips to the counter printer.
  const [phone, setPhone] = useState(false);
  const [cloudOn, setCloudOn] = useState(true);
  const { me, phoneShop, hasPerm } = useAuth();
  const { push } = useToast();
  const cloudShop = me?.cloudPrint ?? false;

  // Read after mount: the choice lives in this browser, which the server cannot see.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setWidth(getPaperWidth());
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

  function choose(next: PaperWidth) {
    setPaperWidth(next);
    setWidth(next);
    push(next === 80 ? "80mm paper (XP-80C and similar)" : "58mm paper");
  }

  function chooseDocument(next: DocumentPaper) {
    setDocumentPaper(next);
    setDocument(next);
    push(next === "a5" ? "A5 invoice paper. The roll printer is unchanged." : "Invoices use the receipt roll");
  }

  return (
    <Card className="space-y-3">
      <CardTitle icon={Printer} title="Receipt printer paper" hint={phoneShop ? "For the printer on this device. Every voucher, receipt and warranty card is sized to it." : "For the printer on this device. Every receipt is sized to it."} />
      <div className="grid grid-cols-2 gap-2">
        {([58, 80] as const).map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => choose(w)}
            className={cn(
              "rounded-lg border-2 px-3 py-3 text-left transition",
              width === w ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40" : "border-gray-200 hover:border-gray-300 dark:border-gray-700"
            )}
          >
            <div className="text-base font-bold">{w}mm</div>
            <div className="text-xs text-gray-500">{w === 80 ? "XP-80C, XP-A300M, most counter printers" : "Small Bluetooth and phone printers"}</div>
          </button>
        ))}
      </div>
      <Select label="Invoice and quotation paper" value={documentPaper} onChange={(e) => chooseDocument(e.target.value === "a5" ? "a5" : "roll")}>
        <option value="roll">Receipt roll (58mm / 80mm)</option>
        <option value="a5">A5 (148mm × 210mm)</option>
      </Select>
      <p className="text-xs text-gray-500">Sale invoices print on this paper. A5 is 148mm × 210mm on a sheet printer. The roll above is unchanged.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => {
          printSaleReceipt({
            txnNo: "TEST-0001", at: new Date().toISOString(),
            shopName: me?.business?.name ?? "Mahar Mini POS", shopLogo: me?.business?.logoUrl ?? undefined,
            shopPhone: me?.business?.phone ?? undefined, shopAddress: me?.business?.address ?? undefined,
            currency: me?.business?.currency,
            cashierName: me?.user.name, customerName: undefined,
            lines: [{ name: `Test print · ${width}mm paper`, quantity: 1, unitPrice: 10000 }, { name: "Sample item with a longer name", quantity: 2, unitPrice: 2500 }],
            subtotal: 15000, discount: 0, total: 15000, paid: 15000, change: 0, credit: 0,
          }, null, "roll");
        }}>
          <Printer size={16} className="mr-1 inline" />Test print
        </Button>
        <p className="text-xs text-gray-500">In the print window choose the printer and keep Margins on Default and Scale on 100%. Allow pop-ups for this site if the print window does not open.</p>
      </div>

      {cloudShop && phone && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <div>
            <div className="text-sm font-semibold">Counter printer (Cloud Print)</div>
            <p className="mt-1 text-xs text-gray-500">
              {cloudOn
                ? "On: Print sends the slip to the shop's XP-80C (80mm). ဖုန်းကနေ Print နှိပ်ရင် ဆိုင်ရဲ့ printer ကနေ ထွက်ပါမယ်။"
                : "Off: slips print on this phone's own printer, at the paper size above."}
            </p>
          </div>
          <Button variant={cloudOn ? "primary" : "secondary"} onClick={toggleCloud}>{cloudOn ? "On" : "Off"}</Button>
        </div>
      )}
      {cloudShop && !phone && hasPerm("settings.manage") && (
        <p className="text-xs text-gray-500">
          Phones print on the counter printer through the <Link href="/print-station" className="font-medium text-blue-600 hover:underline">print station</Link>. Keep it open on the PC the printer is attached to.
        </p>
      )}

    </Card>
  );
}
