"use client";

import Link from "next/link";
import { useRef, type Ref } from "react";
import { MaharLogo } from "@/components/MaharLogo";
import { useAuth } from "@/components/AppShell";
import { Button, Modal, useToast } from "@/components/ui";
import { fmtDateTime, fmtMoneyPlain } from "@/lib/format";
import { PAWN_TRANSACTION_LABELS, type PawnReceiptItem, type PawnTransaction } from "@/lib/pawnTransactions";
import { printElement } from "@/lib/printReceipt";
import { shopAddressLine } from "@/lib/shopAddress";

export function PawnPaymentSlip({ pawn, transaction, shopName, shopPhone, shopAddress, logo, branchName, printableRef }: {
  pawn: PawnReceiptItem;
  transaction: PawnTransaction;
  shopName?: string;
  shopPhone?: string | null;
  shopAddress?: string;
  logo?: string | null;
  branchName?: string;
  printableRef: Ref<HTMLDivElement>;
}) {
  const money = (amount: string) => fmtMoneyPlain(amount, pawn.currency);

  return (
    <div ref={printableRef} className="mx-auto w-full max-w-[70mm] space-y-2 bg-white px-2 py-3 text-xs leading-relaxed text-black [overflow-wrap:anywhere]">
      <header className="break-inside-avoid border-b border-dashed border-gray-500 pb-2 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- The print frame uses the shop image directly. */}
        {logo ? <img src={logo} alt="" className="slip-logo mx-auto mb-1 h-10 max-w-28 object-contain" /> : (
          <MaharLogo size={40} alt="" festive={false} className="mx-auto mb-1" />
        )}
        {shopName && <p className="text-sm font-bold">{shopName}</p>}
        {branchName && <p>{branchName}</p>}
        {shopPhone && <p>{shopPhone}</p>}
        {shopAddress && <p>{shopAddress}</p>}
        <p className="mt-1 font-bold">Pawn payment slip</p>
      </header>
      <dl className="grid break-inside-avoid grid-cols-2 gap-x-2 gap-y-1 border-b border-dashed border-gray-500 pb-2 [&_dd]:text-right">
        <dt>Payment date</dt><dd>{fmtDateTime(transaction.createdAt)}</dd>
        <dt>Pawn number</dt><dd>{pawn.txnNo}</dd>
        <dt>Customer</dt><dd>{pawn.customerName}</dd>
        <dt>Item</dt><dd>{pawn.itemName}</dd>
        <dt>Transaction type</dt><dd>{PAWN_TRANSACTION_LABELS[transaction.action]}</dd>
      </dl>
      <dl className="grid break-inside-avoid grid-cols-2 gap-x-2 gap-y-1 border-b border-dashed border-gray-500 pb-2 [&_dd]:text-right">
        {BigInt(transaction.received) > 0n && <>
          <dt className="font-semibold">Payment amount</dt><dd className="font-bold">{money(transaction.received)}</dd>
          <dt>Applied to interest</dt><dd>{money(transaction.interest)}</dd>
        </>}
        {BigInt(transaction.principal) > 0n && <><dt>Pawn principal collected</dt><dd>{money(transaction.principal)}</dd></>}
        {BigInt(transaction.prepaid) > 0n && <><dt>Added to prepaid interest</dt><dd>{money(transaction.prepaid)}</dd></>}
        {BigInt(transaction.prepaidApplied) > 0n && <><dt>Prepaid interest used</dt><dd>{money(transaction.prepaidApplied)}</dd></>}
        {BigInt(transaction.refund) > 0n && <><dt>Interest refund</dt><dd>{money(transaction.refund)}</dd></>}
        {transaction.remainingInterest !== null && <><dt>Remaining interest</dt><dd>{money(transaction.remainingInterest)}</dd></>}
        {transaction.prepaidBalance !== null && <><dt>Prepaid interest</dt><dd>{money(transaction.prepaidBalance)}</dd></>}
        {transaction.deadline && <><dt>Redemption deadline</dt><dd>{transaction.deadline}</dd></>}
      </dl>
      <p className="text-center text-[10px]">
        <span>Receipt reference</span><br />{transaction.id}
      </p>
    </div>
  );
}

export function PawnPaymentSlipDialog({ pawn, transaction, branchName, historyHref, onClose }: {
  pawn: PawnReceiptItem;
  transaction: PawnTransaction;
  branchName?: string;
  historyHref?: string;
  onClose: () => void;
}) {
  const { me } = useAuth();
  const { push } = useToast();
  const printable = useRef<HTMLDivElement>(null);

  return (
    <Modal open onClose={onClose} title="Pawn payment slip" footer={<>
      {historyHref && <Link href={historyHref} className="inline-flex items-center rounded-lg px-3 text-sm hover:bg-gray-50 dark:hover:bg-night-800">Transaction history</Link>}
      <Button onClick={() => {
        if (printable.current) void printElement(printable.current).catch((error: Error) => push(error.message, "error"));
      }}>Print slip</Button>
    </>}>
      {transaction.walletName && <p className="mb-2 text-center text-sm"><span>Wallet</span> · {transaction.walletName}</p>}
      <PawnPaymentSlip pawn={pawn} transaction={transaction} branchName={branchName} printableRef={printable}
        shopName={me?.business?.name} shopPhone={me?.business?.phone} shopAddress={shopAddressLine(me?.business)} logo={me?.business?.logoUrl} />
    </Modal>
  );
}
