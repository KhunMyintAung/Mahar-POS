import type { Ref } from "react";
import { code128DataUrl } from "@/lib/code128";
import { fmtMoneyPlain } from "@/lib/format";
import { percentOf } from "@/lib/money";
import { pawnBalance, pawnInterestDue, pawnMonthlyInterest, type PawnTerms } from "@/lib/pawnTerms";

export interface Pawn extends PawnTerms {
  id: string; txnNo: string; customerName: string; customerPhone: string | null;
  itemName: string; serial: string | null; condition: string;
  branchId: string; marketValue: string; principal: string; currency: string;
  date: string; dueDate: string; graceUntil: string | null;
  status: "ACTIVE" | "REDEEMED" | "FORFEITED"; closedDate: string | null; interestPaid: string | null;
  capitalizedInterest?: string; renewedFrom?: string | null;
  periodInterestPaid?: string; interestCredit?: string; version?: number;
  updatedAt?: string;
}

export const PAWN_STATUS_LABELS = { ACTIVE: "Pawn held", REDEEMED: "Redeemed", FORFEITED: "Forfeited" } as const;

export type PawnPaymentReceipt = { amount: bigint; applied: bigint; credit: bigint; date: string };

export function PawnVoucher({ pawn, shopName, shopPhone, branch, payment, printableRef }: {
  pawn: Pawn;
  shopName?: string;
  shopPhone?: string | null;
  branch?: string;
  payment?: PawnPaymentReceipt;
  printableRef: Ref<HTMLDivElement>;
}) {
  const money = (minor: string | bigint) => fmtMoneyPlain(minor, pawn.currency);
  const principal = BigInt(pawn.principal);
  const balance = pawnBalance(pawn);
  const earlyRate = pawn.earlyRateBps / 100;
  const monthlyRate = pawn.monthlyRateBps / 100;
  const earlyInterest = percentOf(principal, String(earlyRate));
  const monthlyInterest = pawnMonthlyInterest(balance, pawn.monthlyRateBps);
  // Keep bars wide enough for a thermal scanner. Long serials still appear as text.
  const barcode = pawn.serial && code128DataUrl(pawn.serial);

  return (
    <div ref={printableRef} className="mx-auto w-full max-w-[72mm] space-y-2 bg-white px-2 py-3 text-xs leading-relaxed text-black [overflow-wrap:anywhere]">
      <header className="break-inside-avoid border-b border-dashed border-gray-500 pb-2 text-center">
        {shopName && <p className="text-base font-bold">{shopName}</p>}
        <p className="font-bold">Pawn voucher</p>
        {branch && <p>{branch}</p>}
        {shopPhone && <p>{shopPhone}</p>}
      </header>

      <dl className="grid break-inside-avoid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-1 border-b border-dashed border-gray-500 pb-2 [&_dd]:text-right">
        <dt>Pawn number</dt><dd className="font-bold">{pawn.txnNo}</dd>
        <dt>Date</dt><dd>{pawn.date}</dd>
        <dt>Redemption deadline</dt><dd className="font-semibold">{pawn.dueDate}</dd>
        {pawn.graceUntil && <><dt>Extended deadline</dt><dd>{pawn.graceUntil}</dd></>}
        <dt>Customer</dt><dd>{pawn.customerName}</dd>
        {pawn.customerPhone && <><dt>Customer phone</dt><dd>{pawn.customerPhone}</dd></>}
        <dt>Status</dt><dd><span>{PAWN_STATUS_LABELS[pawn.status]}</span>{pawn.closedDate && <><br />{pawn.closedDate}</>}</dd>
      </dl>

      {payment && <dl className="grid break-inside-avoid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-1 border-b border-dashed border-gray-500 pb-2 [&_dd]:text-right">
        <dt>Payment date</dt><dd>{payment.date}</dd>
        <dt className="font-bold">Payment amount</dt><dd className="font-bold">{money(payment.amount)}</dd>
        <dt>Applied to interest</dt><dd>{money(payment.applied)}</dd>
        {payment.credit > 0n && <><dt>Added to prepaid interest</dt><dd>{money(payment.credit)}</dd></>}
      </dl>}

      <div className="space-y-1">
        <p className="font-bold"><span>Item</span> · {pawn.itemName}</p>
        {pawn.serial && <p><span>IMEI or serial number</span> · {pawn.serial}</p>}
        {barcode && barcode.modules <= 264 && (
          // eslint-disable-next-line @next/next/no-img-element -- Generated barcode with a fixed physical print width.
          <img src={barcode.url} alt="" className="mx-auto h-auto max-w-full" style={{ width: `${barcode.modules / 4}mm` }} />
        )}
        <div className="rounded border border-black px-2 py-1">
          <p className="font-bold">Condition and faults found</p>
          <p className="whitespace-pre-wrap">{pawn.condition}</p>
        </div>
      </div>

      <dl className="grid break-inside-avoid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-1 border-y border-dashed border-gray-500 py-2 [&_dd]:text-right">
        <dt className="font-bold">Principal</dt><dd className="font-bold">{money(pawn.principal)}</dd>
        {pawn.status === "ACTIVE" && <>
          {!pawn.renewedFrom && <><dt><span>Early redemption</span> ({earlyRate}%)<br /><span>Through day</span> {pawn.earlyDays}</dt><dd>{money(earlyInterest)}</dd></>}
          {balance > principal && <><dt>Interest added to balance</dt><dd>{money(balance - principal)}</dd></>}
          <dt><span>Monthly interest</span> ({monthlyRate}%)</dt><dd>{money(monthlyInterest)}</dd>
        </>}
        <dt>Interest paid</dt><dd>{money(pawn.interestPaid ?? 0n)}</dd>
        {pawn.status === "ACTIVE" && BigInt(pawn.periodInterestPaid ?? 0) > 0n && <>
          <dt>Remaining interest</dt><dd>{money(pawnInterestDue(pawn))}</dd>
        </>}
        {pawn.status === "ACTIVE" && BigInt(pawn.interestCredit ?? 0) > 0n && <>
          <dt>Prepaid interest</dt><dd>{money(pawn.interestCredit ?? 0n)}</dd>
        </>}
        <dt className="font-bold">Remaining principal</dt><dd className="font-bold">{money(pawn.status === "ACTIVE" ? balance : 0n)}</dd>
      </dl>

      <div className="space-y-1">
        <p className="font-bold">Pawn terms</p>
        <p>The owner can renew the pawn at the deadline. Unpaid interest is added to the balance when the pawn is renewed. Interest for the next month is calculated on that balance.</p>
        {pawn.termsNote && <p className="whitespace-pre-wrap">{pawn.termsNote}</p>}
      </div>
      <div className="grid break-inside-avoid grid-cols-2 gap-3 pt-8 text-center">
        <p className="border-t border-black pt-1">Customer signature</p>
        <p className="border-t border-black pt-1">Shop signature</p>
      </div>
    </div>
  );
}
