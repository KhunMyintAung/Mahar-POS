"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { Button, Card, Empty, Input, Select, Table } from "@/components/ui";
import { api } from "@/lib/client";
import { asCurrency, CURRENCIES, type Currency } from "@/lib/currency";
import { isDeviceShop } from "@/lib/device";
import { fmtMoneyPlain } from "@/lib/format";
import { PAWN_IMPORT_LIMIT } from "@/lib/pawnImport";
import type { PawnImportPreview } from "@/services/pawnImportService";

const linkStyle = "inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800";

export default function PawnImportPage() {
  const { me, hasPerm, branches, defaultBranchId, featureEnabled } = useAuth();
  const [branchId, setBranchId] = useState("");
  const [selectedCurrency, setCurrency] = useState<Currency>();
  const [file, setFile] = useState<File>();
  const [review, setReview] = useState<{ csv: string; data: PawnImportPreview }>();
  const [saved, setSaved] = useState<PawnImportPreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const allowed = Boolean(me?.pawnEnabled) && me?.user.roleName === "Owner" && hasPerm("pawn.manage") && !isDeviceShop();
  const branch = branchId || defaultBranchId;
  const currency = selectedCurrency ?? asCurrency(me?.business?.currency);

  if (!allowed) return <Empty message="Only the owner can import pawn balances" />;

  function clearResult() {
    setReview(undefined);
    setSaved(undefined);
    setError("");
  }

  async function preview(event: FormEvent) {
    event.preventDefault();
    if (!file || !branch || busy) return;
    clearResult();
    if (file.size > PAWN_IMPORT_LIMIT) {
      setError("Choose a UTF-8 CSV file under 500 KB");
      return;
    }
    setBusy(true);
    try {
      let csv: string;
      try {
        csv = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        throw new Error("Choose a UTF-8 CSV file under 500 KB");
      }
      const data = await api<PawnImportPreview>("/api/v1/pawns/import", { method: "POST", body: { csv, branchId: branch, currency } });
      setReview({ csv, data });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not import pawn balances");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!review || review.data.errors.length || review.data.ready === 0 || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await api<PawnImportPreview>("/api/v1/pawns/import", {
        method: "POST",
        body: { csv: review.csv, branchId: branch, currency, previewKey: review.data.key },
      });
      setSaved(data);
      setReview(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not import pawn balances");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-2">
      <PageHeader title="Import pawn balances">
        <Link href="/items/pawns" className={linkStyle}>Pawn items</Link>
        {featureEnabled("reports") && <Link href="/items/pawns/report" className={linkStyle}>Pawn report</Link>}
      </PageHeader>
      <Card>
        <div className="mb-2 space-y-1.5 text-sm leading-snug text-gray-600 dark:text-zinc-300">
          <p>Import active pawns as opening balances. The entries appear in current pawn balances and receivables.</p>
          <p>Use the template columns, a distinct reference for each pawn, and dates in YYYY-MM-DD. Blank rate fields use your pawn settings.</p>
          <p>Replace the example row with your records and save the file as CSV UTF-8 in Excel.</p>
          <a href="/api/v1/pawns/import" download className={linkStyle}>Download CSV template</a>
        </div>
        <form onSubmit={preview} className="flex flex-wrap items-end gap-2">
          <Select label="Branch" required value={branch} disabled={busy} onChange={(event) => { setBranchId(event.target.value); clearResult(); }}>
            <option value="">Choose branch</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="Currency" value={currency} disabled={busy} onChange={(event) => { setCurrency(asCurrency(event.target.value)); clearResult(); }}>
            {CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
          </Select>
          <div className="min-w-40 flex-1">
            <Input type="file" accept=".csv,text/csv" label="CSV file" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0]); clearResult(); }} />
          </div>
          <Button type="submit" disabled={!file || !branch || busy}>Preview import</Button>
        </form>
      </Card>

      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {saved && <Card>
        <p role="status" className="text-sm tabular-nums"><span>Imported</span> {saved.imported} · <span>Already imported</span> {saved.skipped}</p>
      </Card>}
      {review && <Card className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm tabular-nums"><span>Ready to import</span> {review.data.ready} · <span>Already imported</span> {review.data.skipped} · <span>Issues</span> {review.data.errors.length}</p>
          <Button disabled={busy || review.data.ready === 0 || review.data.errors.length > 0} onClick={() => void save()}>Import pawn balances</Button>
        </div>
        {review.data.errors.length > 0 && (
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg bg-red-50 p-2.5 text-xs leading-snug text-red-800 dark:bg-red-500/10 dark:text-red-300">
            {review.data.errors.map((issue, index) => (
              <li key={index}><span>Row</span> {issue.row}{issue.field ? ` · ${issue.field}` : ""} · <span>{issue.reason}</span></li>
            ))}
          </ul>
        )}
        {review.data.rows.length > 0 && (
          <div className="max-h-96 overflow-y-auto">
            <Table grid dense csv={false} headers={["Row", "Pawn number", "Customer", "Item", "Redemption deadline", "Market value", "Remaining principal", "Monthly interest", "Status"]} rightAlign={[5, 6, 7]}>
              {review.data.rows.map((row) => (
                <tr key={row.row} className="[&_td]:px-2 [&_td]:py-1.5">
                  <td>{row.row}</td><td>{row.txnNo}</td><td>{row.customerName}</td><td>{row.itemName}</td><td>{row.dueDate}</td>
                  <td className="text-right tabular-nums">{fmtMoneyPlain(row.marketValue, currency)}</td>
                  <td className="text-right tabular-nums">{fmtMoneyPlain(row.principal, currency)}</td>
                  <td className="text-right tabular-nums">{row.monthlyRateBps / 100}%</td>
                  <td>{row.duplicate ? "Already imported" : "Ready to import"}</td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Card>}
    </div>
  );
}
