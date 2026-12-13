"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { Button, Card, Empty, Input, Modal, Select, Spinner, Table, useToast } from "@/components/ui";
import { ApiClientError, api } from "@/lib/client";
import { addDays } from "@/lib/dates";
import { isDeviceShop } from "@/lib/device";
import { fmtMoneyPlain } from "@/lib/format";
import { toMinor } from "@/lib/money";
import { maxPawnPrincipal, pawnDueDate, pawnInterest, type PawnTerms } from "@/lib/pawnTerms";
import { printElement } from "@/lib/printReceipt";

interface Pawn extends PawnTerms {
  id: string; txnNo: string; customerName: string; customerPhone: string | null;
  itemName: string; serial: string | null; condition: string;
  branchId: string; marketValue: string; principal: string; currency: string;
  date: string; dueDate: string; graceUntil: string | null;
  status: "ACTIVE" | "REDEEMED" | "FORFEITED"; closedDate: string | null; interestPaid: string | null;
}

interface Wallet { id: string; name: string; branchId: string; currency: string }
interface PawnList { rows: Pawn[]; wallets: Wallet[]; total: number; pageSize: number; today: string; terms: PawnTerms }

const EMPTY_FORM = { customerName: "", customerPhone: "", itemName: "", serial: "", condition: "", marketValue: "", principal: "", walletId: "" };
const STATUS = { ACTIVE: "Pawn held", REDEEMED: "Redeemed", FORFEITED: "Forfeited" } as const;
const ACTION_TITLE = { REDEEM: "Redeem pawn", EXTEND: "Extend deadline", FORFEIT: "Forfeit pawn" } as const;
const decimal = /^\d{1,13}(?:\.\d{1,2})?$/;

export default function PawnsPage() {
  const { me, hasPerm } = useAuth();
  const { push } = useToast();
  const allowed = Boolean(me?.pawnEnabled) && hasPerm("pawn.manage") && !isDeviceShop();
  const owner = me?.user.roleName === "Owner";
  const [list, setList] = useState<PawnList | null>(null);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("ACTIVE");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [savingError, setSavingError] = useState("");
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [voucher, setVoucher] = useState<Pawn | null>(null);
  const [action, setAction] = useState<{ pawn: Pawn; kind: keyof typeof ACTION_TITLE } | null>(null);
  const [receiveWallet, setReceiveWallet] = useState("");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const intakeId = useRef<string | null>(null);
  const printable = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    const params = new URLSearchParams({ page: String(page), status: filter, q: query });
    api<PawnList>(`/api/v1/pawns?${params}`).then((data) => {
      if (!active) return;
      setList(data);
      setLoadError("");
    }).catch((error: Error) => {
      if (active) setLoadError(error.message);
    });
    return () => { active = false; };
  }, [allowed, filter, page, query, reload]);

  if (!allowed) return <Empty message="Pawn items require permission and a server-connected shop." />;

  const wallets = list?.wallets.filter((w) => me?.branches.some((branch) => branch.id === w.branchId)) ?? [];
  const payout = wallets.find((w) => w.id === form.walletId);
  const maximum = decimal.test(form.marketValue) ? maxPawnPrincipal(toMinor(form.marketValue), list?.terms.advanceLimitBps) : null;
  const tooHigh = maximum !== null && decimal.test(form.principal) && toMinor(form.principal) > maximum;
  const interest = action && list ? pawnInterest(BigInt(action.pawn.principal), action.pawn.date, list.today, action.pawn) : 0n;

  function edit(field: keyof typeof EMPTY_FORM, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function openAction(pawn: Pawn, kind: keyof typeof ACTION_TITLE) {
    setSavingError("");
    setReceiveWallet("");
    setReason("");
    setUntil("");
    setAction({ pawn, kind });
  }

  async function recordIntake(event: FormEvent) {
    event.preventDefault();
    if (!list || busy || tooHigh) return;
    intakeId.current ??= crypto.randomUUID();
    setBusy(true);
    setSavingError("");
    try {
      const saved = await api<Pawn>("/api/v1/pawns", { method: "POST", body: { ...form, id: intakeId.current, quotedTerms: JSON.stringify(list.terms) } });
      setForm(EMPTY_FORM);
      intakeId.current = null;
      setIntakeOpen(false);
      setVoucher(saved);
      setPage(1);
      setFilter("ACTIVE");
      setSearch("");
      setQuery("");
      setReload((value) => value + 1);
    } catch (error) {
      setSavingError(error instanceof Error ? error.message : "Could not save the pawn.");
      if (error instanceof ApiClientError && error.status === 409) setReload((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function submitAction(event: FormEvent) {
    event.preventDefault();
    if (!action || busy) return;
    setBusy(true);
    setSavingError("");
    try {
      await api(`/api/v1/pawns/${action.pawn.id}`, {
        method: "PATCH",
        body: { action: action.kind, walletId: receiveWallet, until, reason, quotedInterest: interest.toString() },
      });
      setAction(null);
      setReload((value) => value + 1);
    } catch (error) {
      setSavingError(error instanceof Error ? error.message : "Could not save the pawn.");
      if (error instanceof ApiClientError && error.status === 409) setReload((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Pawn items" lead={
        <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(search); }}>
          <Input placeholder="Search pawn number, customer, or item" aria-label="Search pawn items" value={search} onChange={(event) => setSearch(event.target.value)} />
          <Button type="submit" variant="secondary">Search</Button>
          <Select aria-label="Status" value={filter} onChange={(event) => { setPage(1); setFilter(event.target.value); }}>
            <option value="ACTIVE">{STATUS.ACTIVE}</option><option value="REDEEMED">{STATUS.REDEEMED}</option>
            <option value="FORFEITED">{STATUS.FORFEITED}</option><option value="all">All</option>
          </Select>
        </form>
      }>
        <Link href="/pos" className="inline-flex items-center rounded-lg border border-gray-300 font-medium dark:border-gray-700">Sales &amp; POS</Link>
        <Button disabled={!wallets.length} onClick={() => { setSavingError(""); setIntakeOpen(true); }}>Accept pawn</Button>
      </PageHeader>
      {loadError && <Card><p role="alert" className="mb-2 text-red-600">{loadError}</p><Button variant="secondary" onClick={() => setReload((value) => value + 1)}>Try again</Button></Card>}
      {!list && !loadError && <Spinner />}
      {list && !wallets.length && <p className="text-sm text-gray-500">An active branch wallet is required to accept a pawn.</p>}
      {list && (list.rows.length ? (
        <Table headers={["Pawn number", "Customer", "Item", "Principal", "Redemption deadline", "Status", "Actions"]} rightAlign={[3]}>
          {list.rows.map((pawn) => {
            const deadline = pawn.graceUntil ?? pawn.dueDate;
            const overdue = pawn.status === "ACTIVE" && list.today > deadline;
            return <tr key={pawn.id}>
              <td>{pawn.txnNo}</td><td>{pawn.customerName}</td><td>{pawn.itemName}</td>
              <td className="text-right tabular-nums">{fmtMoneyPlain(pawn.principal, pawn.currency)}</td><td>{deadline}</td>
              <td>{overdue ? "Overdue" : STATUS[pawn.status]}</td>
              <td><div className="flex flex-wrap gap-1">
                <Button size="sm" variant="secondary" onClick={() => setVoucher(pawn)}>Voucher</Button>
                {pawn.status === "ACTIVE" && !overdue && <Button size="sm" variant="secondary" onClick={() => openAction(pawn, "REDEEM")}>Redeem pawn</Button>}
                {overdue && owner && <Button size="sm" variant="secondary" onClick={() => openAction(pawn, "EXTEND")}>Extend deadline</Button>}
                {overdue && owner && <Button size="sm" variant="danger" onClick={() => openAction(pawn, "FORFEIT")}>Forfeit pawn</Button>}
              </div></td>
            </tr>;
          })}
        </Table>
      ) : <Empty message="No pawns found." />)}
      {list && (page > 1 || list.total > list.pageSize) && <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="secondary" disabled={page * list.pageSize >= list.total} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}

      <Modal open={intakeOpen} onClose={() => { if (!busy) setIntakeOpen(false); }} title="Accept pawn" wide>
        <form className="space-y-3" onSubmit={recordIntake}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Customer name" required maxLength={120} value={form.customerName} onChange={(e) => edit("customerName", e.target.value)} />
            <Input label="Customer phone" type="tel" maxLength={40} value={form.customerPhone} onChange={(e) => edit("customerPhone", e.target.value)} />
            <Input label="Item description" required maxLength={140} value={form.itemName} onChange={(e) => edit("itemName", e.target.value)} />
            <Input label="IMEI or serial number" maxLength={80} value={form.serial} onChange={(e) => edit("serial", e.target.value)} />
            <Input label="Market value" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={form.marketValue} onChange={(e) => edit("marketValue", e.target.value)} />
            <Input label="Principal" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={form.principal} onChange={(e) => edit("principal", e.target.value)} />
          </div>
          {maximum !== null && <p className={tooHigh ? "text-sm text-red-600" : "text-sm text-gray-500"}><span>Maximum advance</span> {fmtMoneyPlain(maximum, payout?.currency)}</p>}
          {list && <dl className="grid grid-cols-2 gap-1 text-sm text-gray-600 dark:text-gray-400">
            <dt>Early redemption</dt><dd>{list.terms.earlyRateBps / 100}% · <span>Through day</span> {list.terms.earlyDays}</dd>
            <dt>Monthly interest</dt><dd>{list.terms.monthlyRateBps / 100}%</dd>
            <dt>Redemption deadline</dt><dd>{pawnDueDate(list.today, list.terms.termDays)}</dd>
          </dl>}
          <label className="block text-sm font-medium">
            <span>Condition and faults found</span>
            <textarea required maxLength={1500} rows={3} value={form.condition} onChange={(e) => edit("condition", e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-700 dark:bg-gray-900" />
          </label>
          <Select label="Payout wallet" required value={form.walletId} onChange={(e) => edit("walletId", e.target.value)}>
            <option value="">Choose wallet</option>
            {wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {wallet.currency} · {me?.branches.find((branch) => branch.id === wallet.branchId)?.name}</option>)}
          </Select>
          {savingError && <p role="alert" className="text-sm text-red-600">{savingError}</p>}
          <div className="flex justify-end"><Button type="submit" disabled={busy || tooHigh}>Accept pawn</Button></div>
        </form>
      </Modal>

      <Modal open={Boolean(action)} onClose={() => { if (!busy) setAction(null); }} title={action ? ACTION_TITLE[action.kind] : ""}>
        {action && <form className="space-y-3" onSubmit={submitAction}>
          <p className="font-medium">{action.pawn.txnNo} · {action.pawn.itemName}</p>
          {action.kind === "REDEEM" ? <>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt>Principal</dt><dd>{fmtMoneyPlain(action.pawn.principal, action.pawn.currency)}</dd>
              <dt>Interest</dt><dd>{fmtMoneyPlain(interest, action.pawn.currency)}</dd>
              <dt>Total to collect</dt><dd className="font-semibold">{fmtMoneyPlain(BigInt(action.pawn.principal) + interest, action.pawn.currency)}</dd>
            </dl>
            <Select label="Receiving wallet" required value={receiveWallet} onChange={(e) => setReceiveWallet(e.target.value)}>
              <option value="">Choose wallet</option>
              {wallets.filter((wallet) => wallet.branchId === action.pawn.branchId && wallet.currency === action.pawn.currency)
                .map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {wallet.currency}</option>)}
            </Select>
          </> : <>
            {action.kind === "EXTEND" && <Input type="date" label="New redemption deadline" required min={[list?.today ?? "", addDays(action.pawn.graceUntil ?? action.pawn.dueDate, 1)].sort().at(-1)} value={until} onChange={(e) => setUntil(e.target.value)} />}
            {action.kind === "FORFEIT" && <p className="text-sm">Mark this overdue item as forfeited. This closes the pawn.</p>}
            <Input label="Reason" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </>}
          {savingError && <p role="alert" className="text-sm text-red-600">{savingError}</p>}
          <div className="flex justify-end"><Button type="submit" disabled={busy} variant={action.kind === "FORFEIT" ? "danger" : "primary"}>{ACTION_TITLE[action.kind]}</Button></div>
        </form>}
      </Modal>

      <Modal open={Boolean(voucher)} onClose={() => setVoucher(null)} title="Pawn voucher" footer={
        <Button onClick={() => {
          if (printable.current) void printElement(printable.current).catch((error: Error) => push(error.message, "error"));
        }}>Print voucher</Button>
      }>
        {voucher && <div ref={printable} className="mx-auto w-full max-w-[72mm] bg-white p-2 text-xs leading-relaxed text-black">
          <p className="text-center font-bold">{me?.business?.name}</p>
          <p className="text-center font-semibold">Pawn voucher</p>
          <p className="mb-2 text-center">{voucher.txnNo}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words border-y border-dashed border-gray-400 py-2">
            <dt>Customer</dt><dd>{voucher.customerName}{voucher.customerPhone && <><br />{voucher.customerPhone}</>}</dd>
            <dt>Item</dt><dd>{voucher.itemName}{voucher.serial && <><br />{voucher.serial}</>}</dd>
            <dt>Condition and faults found</dt><dd className="whitespace-pre-wrap">{voucher.condition}</dd>
            <dt>Date</dt><dd>{voucher.date}</dd>
            <dt>Redemption deadline</dt><dd>{voucher.dueDate}</dd>
            {voucher.graceUntil && <><dt>Extended deadline</dt><dd>{voucher.graceUntil}</dd></>}
            <dt>Market value</dt><dd>{fmtMoneyPlain(voucher.marketValue, voucher.currency)}</dd>
            <dt>Principal</dt><dd className="font-semibold">{fmtMoneyPlain(voucher.principal, voucher.currency)}</dd>
            <dt>Early redemption</dt><dd>{voucher.earlyRateBps / 100}% · <span>Through day</span> {voucher.earlyDays}</dd>
            <dt>Monthly interest</dt><dd>{voucher.monthlyRateBps / 100}%</dd>
            <dt>Status</dt><dd>{STATUS[voucher.status]} {voucher.closedDate}</dd>
            {voucher.interestPaid !== null && <><dt>Interest paid</dt><dd>{fmtMoneyPlain(voucher.interestPaid, voucher.currency)}</dd></>}
          </dl>
          <p className="mt-2">If overdue, the owner may extend the deadline or forfeit the item. An extension adds no interest.</p>
          {voucher.termsNote && <p className="mt-2 whitespace-pre-wrap">{voucher.termsNote}</p>}
        </div>}
      </Modal>
    </div>
  );
}
