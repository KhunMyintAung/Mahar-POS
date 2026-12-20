"use client";

import { useRef } from "react";
import { Button, Modal } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { portalReceiptTotal, type PortalReceipt } from "@/lib/partnerPortal";
import { printElement } from "@/lib/printReceipt";

export function PartnerSettlementSlip({ receipt, partner, currency, onClose }: {
  receipt: PortalReceipt;
  partner: string;
  currency: string;
  onClose: () => void;
}) {
  const printable = useRef<HTMLDivElement>(null);
  const format = (value: bigint | string) => fmtMoney(value, currency);
  return (
    <Modal open compact onClose={onClose} title="ငွေရှင်းစလစ်" footer={<Button size="sm" onClick={() => {
      if (printable.current) void printElement(printable.current).catch(() => window.alert("စလစ် ထုတ်လို့ မရပါ။"));
    }}>Print slip</Button>}>
      <div ref={printable} className="mx-auto w-full max-w-[70mm] space-y-2 bg-white p-3 text-xs leading-relaxed text-black">
        <header className="flex flex-wrap items-baseline justify-between gap-x-2 border-b border-gray-300 pb-2">
          <b className="break-words text-sm">{partner}</b>
          <span className="text-[11px] tabular-nums">{receipt.id}</span>
        </header>
        <table className="w-full text-left">
          <thead className="border-b border-gray-300">
            <tr>
              <th scope="col" className="pb-1 text-[11px] font-medium">အမည် / မော်ဒယ် / ပြင်ရတဲ့အချက်</th>
              <th scope="col" className="pb-1 text-right text-[11px] font-medium">ငွေပမာဏ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {receipt.lines.map((line) => <tr key={line.no} className="break-inside-avoid align-top">
              <td className="py-1.5 pe-2 [overflow-wrap:anywhere]">
                {line.owner && <strong className="block">{line.owner}</strong>}
                <span>{line.model}</span>
                {line.repair && <p className="text-[11px]">{line.repair}</p>}
              </td>
              <td className="whitespace-nowrap py-1.5 text-right font-medium tabular-nums">{format(line.amount)}</td>
            </tr>)}
          </tbody>
          <tfoot className="border-t border-gray-400 font-semibold">
            <tr><th scope="row" className="pt-1.5">စုစုပေါင်း</th><td className="whitespace-nowrap pt-1.5 text-right tabular-nums">{format(portalReceiptTotal(receipt))}</td></tr>
          </tfoot>
        </table>
      </div>
    </Modal>
  );
}
