"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { Button, Card, Empty, Input, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { isDeviceShop } from "@/lib/device";
import type { listPawnStock, PawnStockInput } from "@/services/pawnStockService";

type Catalog = Awaited<ReturnType<typeof listPawnStock>>;
type Result = { txnNo: string; undoId: string };
const endpoint = "/api/v1/pawns/from-stock";
const initial = {
  customerName: "", customerPhone: "", condition: "", date: "", dueDate: "", principal: "", marketValue: "",
  renewedFrom: "", paid: "", totalPaid: "", credit: "", capitalized: "", monthlyRate: "", earlyRate: "", earlyDays: "",
  serial: "", serialId: "",
};
const more = [
  ["renewedFrom", "Previous renewal deadline", "date"], ["paid", "Interest paid this term", "number"],
  ["totalPaid", "Total interest paid", "number"], ["credit", "Prepaid interest", "number"],
  ["capitalized", "Interest added to principal", "number"], ["monthlyRate", "Monthly interest (%)", "number"],
  ["earlyRate", "Early interest (%)", "number"], ["earlyDays", "Early redemption days", "number"],
] as const;

export default function PawnStockPage() {
  const { me, hasPerm, branches, defaultBranchId } = useAuth();
  const allowed = Boolean(me?.pawnEnabled) && me?.user.roleName === "Owner" && hasPerm("pawn.manage") && !isDeviceShop();
  const [branchId, setBranchId] = useState("");
  const branch = branchId || defaultBranchId;
  const [catalog, setCatalog] = useState<{ branch: string; data: Catalog }>();
  const [revision, refresh] = useState(0);
  const [query, setQuery] = useState("");
  const [itemId, selectItem] = useState("");
  const [requestId, setRequestId] = useState("");
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState<Result>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!allowed || !branch) return;
    let active = true;
    api<Catalog>(`${endpoint}?branchId=${encodeURIComponent(branch)}`)
      .then((data) => { if (active) setCatalog({ branch, data }); })
      .catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [allowed, branch, revision]);

  if (!allowed) return <Empty message="Only the owner can move pawn stock in an accessible branch" />;
  const data = catalog?.branch === branch ? catalog.data : undefined;
  const item = data?.items.find((row) => row.id === itemId);
  const term = query.trim().toLowerCase();
  const shown = data?.items.filter((row) => `${row.name} ${row.sku}`.toLowerCase().includes(term) || row.id === itemId);

  function change(field: keyof typeof initial, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || !branch || !requestId || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body: PawnStockInput = { ...form, serialId: form.serialId || undefined, itemId: item.id, branchId: branch, requestId };
      setSaved(await api<Result>(endpoint, { method: "POST", body }));
      selectItem("");
      setForm(initial);
      refresh((n) => n + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not move pawn stock");
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!saved || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await api<{ summary: string }>(endpoint, { method: "DELETE", body: { undoId: saved.undoId, confirm: true } });
      setSaved(undefined);
      setMessage(data.summary);
      refresh((n) => n + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not undo pawn transfer");
    } finally {
      setBusy(false);
    }
  }

  return <div className="mx-auto max-w-3xl space-y-2">
    <PageHeader title="Move pawn stock"><Link href="/items/pawns" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Pawn items</Link></PageHeader>
    {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    {message && <p role="status" className="text-sm text-brand-700 dark:text-brand-300">{message}</p>}
    {saved && <Card className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-sm"><span>Moved to pawn items</span> <strong>{saved.txnNo}</strong></p>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void undo()}>Undo pawn transfer</Button>
    </Card>}
    <Card>
      <form onSubmit={save} className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <Select label="Branch" value={branch} disabled={busy} onChange={(event) => { setBranchId(event.target.value); selectItem(""); setForm(initial); setError(""); }}>
            <option value="">Choose branch</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Input label="Search pawn stock" value={query} disabled={busy} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <Select label="Pawn stock item" value={itemId} disabled={busy || !data} onChange={(event) => {
          const id = event.target.value;
          selectItem(id);
          setRequestId(crypto.randomUUID());
          setForm({ ...initial, condition: data?.items.find((row) => row.id === id)?.condition ?? "" });
          setError("");
        }}>
          <option value="">Choose a stock item</option>
          {shown?.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.quantity}</option>)}
        </Select>
        {data?.items.length === 0 && <Empty message="No pawn stock in this branch" />}
        {item && <>
          <p className="text-sm text-gray-500 dark:text-zinc-400"><span>Enter the original voucher figures. The pawn number is assigned automatically.</span> <strong>{item.currency}</strong></p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Customer name" required maxLength={120} value={form.customerName} onChange={(e) => change("customerName", e.target.value)} />
            <Input label="Customer phone" value={form.customerPhone} onChange={(e) => change("customerPhone", e.target.value)} />
            <Input label="Intake date" type="date" required max={data?.today} value={form.date} onChange={(e) => change("date", e.target.value)} />
            <Input label="Redemption deadline" type="date" required min={form.date || undefined} value={form.dueDate} onChange={(e) => change("dueDate", e.target.value)} />
            <Input label="Market value" type="number" required min="0.01" step="0.01" value={form.marketValue} onChange={(e) => change("marketValue", e.target.value)} />
            <Input label="Principal" type="number" required min="0.01" step="0.01" value={form.principal} onChange={(e) => change("principal", e.target.value)} />
            {item.trackSerial
              ? <Select label="IMEI / Serial" required value={form.serialId} onChange={(e) => change("serialId", e.target.value)}>
                <option value="">Choose the in-stock IMEI for this pawn</option>
                {item.serials.map((serial) => <option key={serial.id} value={serial.id}>{serial.imei}</option>)}
              </Select>
              : <Input label="IMEI / Serial" value={form.serial} onChange={(e) => change("serial", e.target.value)} />}
            <Input label="Condition" value={form.condition} onChange={(e) => change("condition", e.target.value)} />
          </div>
          <details className="rounded-lg border border-gray-200 px-2.5 py-1.5 dark:border-night-700">
            <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium leading-snug">Existing interest and renewal</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {more.map(([field, label, type]) => <Input key={field} label={label} type={type} min={type === "number" ? "0" : undefined}
                step={field === "earlyDays" ? "1" : "0.01"} value={form[field]} onChange={(e) => change(field, e.target.value)} />)}
            </div>
          </details>
          <Button type="submit" disabled={busy || (item.trackSerial && !item.serials.length)}>Move to pawn items</Button>
        </>}
      </form>
    </Card>
  </div>;
}
