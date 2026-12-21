"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { PawnPaymentSlipDialog } from "@/components/PawnPaymentSlip";
import { Button, Card, Empty, Spinner, Table } from "@/components/ui";
import { api } from "@/lib/client";
import { isDeviceShop } from "@/lib/device";
import { fmtDateTime, fmtMoneyPlain } from "@/lib/format";
import { PAWN_TRANSACTION_LABELS, type PawnTransaction, type PawnTransactionPage } from "@/lib/pawnTransactions";

export default function PawnTransactionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { me, hasPerm } = useAuth();
  const allowed = Boolean(me?.pawnEnabled) && hasPerm("pawn.manage") && !isDeviceShop();
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<{ key: string; history?: PawnTransactionPage; error?: string }>();
  const [selected, setSelected] = useState<PawnTransaction | null>(null);
  const key = `${id}:${page}:${retry}`;

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    api<PawnTransactionPage>(`/api/v1/pawns/${encodeURIComponent(id)}/transactions?page=${page}`).then((history) => {
      if (active) setData({ key, history });
    }).catch((error: Error) => {
      if (active) setData({ key, error: error.message });
    });
    return () => { active = false; };
  }, [allowed, id, key, page]);

  if (!allowed) return <Empty message="Pawn items require permission and a server-connected shop." />;

  const current = data?.key === key ? data : undefined;
  const history = current?.history;

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      <PageHeader title="Transaction history" lead={history && (
        <div className="min-w-0">
          <p className="font-semibold leading-snug">{history.pawn.txnNo} · {history.pawn.itemName}</p>
          <p className="text-sm text-gray-500 dark:text-zinc-400">{history.pawn.customerName} · {history.pawn.branchName}</p>
        </div>
      )}>
        <Link href="/items/pawns" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Pawn items</Link>
      </PageHeader>
      {!current && <Spinner />}
      {current?.error && <Card>
        <p role="alert" className="mb-2 text-sm text-red-600 dark:text-red-400">{current.error}</p>
        <Button variant="secondary" onClick={() => setRetry(retry + 1)}>Try again</Button>
      </Card>}
      {history && (history.rows.length > 0 ? (
        <Table grid dense csv={false} headers={["Payment date", "Transaction type", "Payment amount", "Applied to interest", "Added to prepaid interest", "Interest refund", ""]} rightAlign={[2, 3, 4, 5]}>
          {history.rows.map((row) => (
            <tr key={row.id} className="[&_td]:px-2 [&_td]:py-1.5">
              <td className="tabular-nums">{fmtDateTime(row.createdAt)}</td>
              <td>{PAWN_TRANSACTION_LABELS[row.action]}
                {BigInt(row.interestDiscount) > 0n && <span className="block text-xs text-gray-500 dark:text-zinc-400"><span>Interest discount</span> · {fmtMoneyPlain(row.interestDiscount, history.pawn.currency)}{row.note ? ` · ${row.note}` : ""}</span>}
              </td>
              <td className="text-right font-semibold tabular-nums">{fmtMoneyPlain(row.received, history.pawn.currency)}</td>
              <td className="text-right tabular-nums">{fmtMoneyPlain(row.interest, history.pawn.currency)}</td>
              <td className="text-right tabular-nums">{fmtMoneyPlain(row.prepaid, history.pawn.currency)}</td>
              <td className="text-right tabular-nums">{fmtMoneyPlain(row.refund, history.pawn.currency)}</td>
              <td className="text-right"><Button size="sm" variant="secondary" onClick={() => setSelected(row)}>View slip</Button></td>
            </tr>
          ))}
        </Table>
      ) : <Card><Empty message="No pawn transactions recorded yet." /></Card>)}
      {history && (page > 1 || history.total > history.pageSize) && <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button size="sm" variant="secondary" disabled={page * history.pageSize >= history.total} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}
      {history && selected && <PawnPaymentSlipDialog pawn={history.pawn} transaction={selected} branchName={history.pawn.branchName} onClose={() => setSelected(null)} />}
    </div>
  );
}
