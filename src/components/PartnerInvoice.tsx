"use client";

import { Button, Modal } from "@/components/ui";
import {
  partnerInvoiceCss, partnerInvoiceHtml, partnerInvoiceNo, partnerInvoicePrintCss,
  type PartnerInvoiceData, type PartnerInvoiceShop,
} from "@/lib/partnerInvoice";
import type { PortalReceipt } from "@/lib/partnerPortal";

/** Print the A4 sheet, or save it as PDF from the same print dialog. It stays in
 *  this device's print window: the roll and phone print apps are for slips. */
function printPartnerInvoice(invoice: PartnerInvoiceData): boolean {
  const popup = window.open("", "_blank", "width=820,height=1000");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(
    `<!doctype html><html lang="my"><head><meta charset="utf-8"><title>${invoice.invoiceNo}</title>`
    + `<style>${partnerInvoicePrintCss()}</style></head><body>${partnerInvoiceHtml(invoice)}`
    + `<script>window.onload=()=>window.print();</script></body></html>`,
  );
  popup.document.close();
  return true;
}

export function PartnerInvoiceModal({ invoice, onClose }: {
  invoice: PartnerInvoiceData;
  onClose: () => void;
}) {
  return (
    <Modal open wide compact onClose={onClose}
      title={invoice.status === "paid" ? "ငွေရှင်း Invoice" : "ငွေတောင်းခံ Invoice"}
      footer={<Button size="sm" onClick={() => {
        if (!printPartnerInvoice(invoice)) window.alert("Print window ဖွင့်လို့ မရပါ။ Popup ခွင့်ပြုပေးပါ။");
      }}>Print / PDF ထုတ်မည်</Button>}>
      <style>{partnerInvoiceCss()}</style>
      <div className="overflow-hidden rounded-lg ring-1 ring-gray-200 dark:ring-night-750"
        dangerouslySetInnerHTML={{ __html: partnerInvoiceHtml(invoice) }} />
    </Modal>
  );
}

/** A settlement receipt on the same invoice sheet, marked paid. The receipt id
 *  (PS-0001) stays the document number, as in the ledger. */
export function PartnerSettlementSlip({ receipt, partner, currency, shop, onClose }: {
  receipt: PortalReceipt;
  partner: string;
  currency: string;
  shop?: PartnerInvoiceShop;
  onClose: () => void;
}) {
  return (
    <PartnerInvoiceModal onClose={onClose} invoice={{
      invoiceNo: receipt.id,
      issuedAt: receipt.paidAt,
      partner,
      status: "paid",
      currency,
      lines: receipt.lines,
      shop: shop ?? { name: "Mahar Shwe Mobile" },
    }} />
  );
}

/** The unpaid invoice number for a partner, drawn today. */
export function unpaidPartnerInvoiceNo(partner: string): string {
  return partnerInvoiceNo(partner, new Date().toISOString());
}
