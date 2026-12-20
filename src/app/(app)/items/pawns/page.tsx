"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { useAuth } from "@/components/AppShell";
import { PageHeader } from "@/components/PageHeader";
import { PAWN_STATUS_LABELS as STATUS, PawnVoucher, type Pawn } from "@/components/PawnVoucher";
import { PawnPaymentSlipDialog } from "@/components/PawnPaymentSlip";
import { Button, Card, Empty, Input, Modal, Select, Spinner, Table, useToast } from "@/components/ui";
import { ApiClientError, api } from "@/lib/client";
import { isDeviceShop } from "@/lib/device";
import { fmtMoneyPlain } from "@/lib/format";
import { minorToDecimalString, toMinor } from "@/lib/money";
import { maxPawnPrincipal, pawnBalance, pawnDueDate, pawnInterestDue, pawnMonthlyInterest, pawnRedemption, splitPawnInterestPayment, type PawnTerms } from "@/lib/pawnTerms";
import type { PawnTransaction } from "@/lib/pawnTransactions";
import { printElement } from "@/lib/printReceipt";

interface Wallet { id: string; name: string; branchId: string; currency: string }
interface PawnList { rows: Pawn[]; wallets: Wallet[]; total: number; pageSize: number; today: string; terms: PawnTerms }

const EMPTY_FORM = { customerName: "", customerPhone: "", itemName: "", serial: "", condition: "", marketValue: "", principal: "", dueDate: "", walletId: "" };
const ACTION_TITLE = { PAY_INTEREST: "Collect interest", REDEEM: "Redeem pawn", RENEW: "Extend deadline", FORFEIT: "Forfeit pawn" } as const;
const decimal = /^\d{1,13}(?:\.\d{1,2})?$/;

export default function PawnsPage() {
  const router = useRouter();
  const { me, hasPerm, featureEnabled } = useAuth();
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
  const [slip, setSlip] = useState<{ pawn: Pawn; transaction: PawnTransaction } | null>(null);
  const [action, setAction] = useState<{ pawn: Pawn; kind: keyof typeof ACTION_TITLE } | null>(null);
  const [receiveWallet, setReceiveWallet] = useState("");
  const [payInterest, setPayInterest] = useState(true);
  const [paymentAmount, setPaymentAmount] = useState("");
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
  const selected = action?.pawn;
  const deadline = selected ? selected.graceUntil ?? selected.dueDate : "";
  const redemption = selected && list ? pawnRedemption(selected, list.today) : null;
  const renewal = selected && action?.kind === "RENEW"
    ? { deadline: pawnDueDate(deadline), interest: pawnInterestDue(selected) }
    : null;
  const renewedBalance = renewal && selected
    ? pawnBalance(selected) + (payInterest ? 0n : renewal.interest)
    : 0n;
  const advanceCredit = BigInt(selected?.interestCredit ?? 0);
  const nextInterest = selected && renewal ? pawnMonthlyInterest(renewedBalance, selected.monthlyRateBps) : 0n;
  const nextCredit = splitPawnInterestPayment(advanceCredit, nextInterest);
  const collectingInterest = selected && action?.kind === "PAY_INTEREST" ? selected : null;
  const interestDue = collectingInterest ? pawnInterestDue(collectingInterest) : 0n;
  const received = decimal.test(paymentAmount) ? toMinor(paymentAmount) : 0n;
  const payment = collectingInterest && received > 0n ? splitPawnInterestPayment(received, interestDue) : null;
  const chooseWallet = action?.kind === "REDEEM" || Boolean(collectingInterest)
    || (action?.kind === "FORFEIT" && advanceCredit > 0n) || Boolean(renewal && payInterest && renewal.interest > 0n);
  const eligibleWallets = selected
    ? wallets.filter((wallet) => wallet.branchId === selected.branchId && wallet.currency === selected.currency)
    : [];

  function edit(field: keyof typeof EMPTY_FORM, value: string) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function openAction(pawn: Pawn, kind: keyof typeof ACTION_TITLE) {
    setSavingError("");
    setReceiveWallet("");
    setReason("");
    setPayInterest(true);
    setPaymentAmount("");
    setAction({ pawn, kind });
  }

  async function recordIntake(event: FormEvent) {
    event.preventDefault();
    if (!list || busy || tooHigh) return;
    intakeId.current ??= crypto.randomUUID();
    setBusy(true);
    setSavingError("");
    try {
      const saved = await api<Pawn>("/api/v1/pawns", {
        method: "POST", body: { ...form, dueDate: form.dueDate || undefined, id: intakeId.current, quotedTerms: JSON.stringify(list.terms) },
      });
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
    if (!action || busy || (collectingInterest && !payment)) return;
    setBusy(true);
    setSavingError("");
    try {
      const body = {
        action: renewal ? (payInterest ? "RENEW_PAID" : "RENEW_UNPAID") : action.kind,
        walletId: chooseWallet ? receiveWallet : undefined,
        quotedVersion: action.pawn.version ?? 0,
        quotedDeadline: deadline,
        quotedInterest: renewal ? renewal.interest.toString() : redemption?.interestToCollect.toString(),
        reason,
        amount: paymentAmount,
      };
      const { pawn, transaction } = await api<{ pawn: Pawn; transaction: PawnTransaction }>(`/api/v1/pawns/${action.pawn.id}`, {
        method: "PATCH",
        body,
      });
      if (transaction && (action.kind === "PAY_INTEREST" || (action.kind === "RENEW" && BigInt(transaction.received) > 0n))) {
        setSlip({ pawn, transaction });
      } else if (action.kind !== "FORFEIT") {
        setVoucher(pawn);
      }
      setAction(null);
      setReload((value) => value + 1);
    } catch (error) {
      setSavingError(error instanceof Error ? error.message : "Could not save the pawn.");
      if (error instanceof ApiClientError && error.status === 409) {
        push(error.message, "error");
        setAction(null);
        setReload((value) => value + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-2">
      <PageHeader
        title="Pawn items"
        lead={
          <form className="flex min-w-0 flex-1 items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); setPage(1); setQuery(search); }}>
            <div className="min-w-0 flex-1">
              <Input className="h-9! min-h-9! px-2.5 py-1 text-sm" placeholder="Search pawn items" aria-label="Search pawn items" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            <Button type="submit" variant="secondary" size="sm" aria-label="Search" title="Search"><Search size={16} /></Button>
            <Select className="h-9! min-h-9! w-28 px-2 py-1 text-sm sm:w-36" aria-label="Status" value={filter} onChange={(event) => { setPage(1); setFilter(event.target.value); }}>
              <option value="ACTIVE">{STATUS.ACTIVE}</option><option value="REDEEMED">{STATUS.REDEEMED}</option>
              <option value="FORFEITED">{STATUS.FORFEITED}</option><option value="all">All</option>
            </Select>
          </form>
        }
      >
        {/* Accept pawn and Export first so they stay visible on a phone; the rest go to the overflow menu. */}
        <Button disabled={!wallets.length} onClick={() => { setSavingError(""); setIntakeOpen(true); }}>Accept pawn</Button>
        <a href="/api/v1/pawns/export" download className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Export Excel</a>
        {featureEnabled("reports") && (owner || hasPerm("report.view")) && <Link href="/items/pawns/report" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Pawn report</Link>}
        {owner && <Link href="/items/pawns/from-stock" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Move pawn stock</Link>}
        {owner && <Link href="/items/pawns/import" className="inline-flex min-h-9 items-center whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium hover:bg-gray-50 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:hover:bg-night-800">Import CSV</Link>}
      </PageHeader>
      {loadError && <Card><p role="alert" className="mb-2 text-red-600 dark:text-red-400">{loadError}</p><Button variant="secondary" onClick={() => setReload((value) => value + 1)}>Try again</Button></Card>}
      {!list && !loadError && <Spinner />}
      {list && !wallets.length && <p className="text-sm text-gray-500 dark:text-zinc-400">An active branch wallet is required to accept a pawn.</p>}
      {list && (list.rows.length ? (
        <Table grid dense headers={["Pawn number", "Customer", "Item", "Intake date", "Remaining principal", "Interest due", "Redemption deadline", "Status", ""]} rightAlign={[4, 5]}>
          {list.rows.map((pawn) => {
            const deadline = pawn.graceUntil ?? pawn.dueDate;
            const overdue = pawn.status === "ACTIVE" && list.today > deadline;
            const due = pawn.status === "ACTIVE" && list.today === deadline;
            return <tr key={pawn.id} className="[&_td]:px-2 [&_td]:py-1.5 hover:bg-gray-50 dark:hover:bg-night-800/70">
              <td title={pawn.txnNo} className="font-medium">{pawn.txnNo}</td>
              <td title={pawn.customerName}><span className="block max-w-[9rem] truncate">{pawn.customerName}</span></td>
              <td title={pawn.itemName}><span className="block max-w-[13rem] truncate">{pawn.itemName}</span></td>
              <td className="tabular-nums">{pawn.date}</td>
              <td className="text-right tabular-nums">{fmtMoneyPlain(pawn.status === "ACTIVE" ? pawnBalance(pawn) : 0n, pawn.currency)}</td>
              <td className="text-right tabular-nums">{pawn.status === "ACTIVE" ? fmtMoneyPlain(pawnInterestDue(pawn), pawn.currency) : "—"}</td><td>{deadline}</td>
              <td>{overdue ? "Overdue" : due ? "Due today" : STATUS[pawn.status]}</td>
              <td>
                <Select className="h-9! min-h-9! w-28 px-1.5 py-0 text-xs! sm:text-xs!" aria-label="Actions" value="" onChange={(event) => {
                  const kind = event.target.value;
                  if (kind === "VOUCHER") setVoucher(pawn);
                  else if (kind === "TRANSACTIONS") router.push(`/items/pawns/${encodeURIComponent(pawn.id)}/transactions`);
                  else if (Object.hasOwn(ACTION_TITLE, kind)) openAction(pawn, kind as keyof typeof ACTION_TITLE);
                }}>
                  <option value="" disabled>Actions</option>
                  <option value="VOUCHER">Voucher</option>
                  <option value="TRANSACTIONS">Transaction history</option>
                  {pawn.status === "ACTIVE" && <option value="PAY_INTEREST">Collect interest</option>}
                  {pawn.status === "ACTIVE" && !overdue && <option value="REDEEM">Redeem pawn</option>}
                  {owner && pawn.status === "ACTIVE" && <option value="RENEW" disabled={!due && !overdue}>Extend deadline</option>}
                  {overdue && owner && <option value="FORFEIT">Forfeit pawn</option>}
                </Select>
              </td>
            </tr>;
          })}
        </Table>
      ) : <Card><Empty message="No pawns found." actionLabel={wallets.length ? "Accept pawn" : undefined} onAction={() => { setSavingError(""); setIntakeOpen(true); }} /></Card>)}
      {list && (page > 1 || list.total > list.pageSize) && <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="secondary" disabled={page * list.pageSize >= list.total} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}

      <Modal open={intakeOpen} onClose={() => { if (!busy) setIntakeOpen(false); }} title="Accept pawn" wide>
        <form className="space-y-2" onSubmit={recordIntake}>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="Customer name" required maxLength={120} value={form.customerName} onChange={(e) => edit("customerName", e.target.value)} />
            <Input label="Customer phone" type="tel" maxLength={40} value={form.customerPhone} onChange={(e) => edit("customerPhone", e.target.value)} />
            <Input label="Item description" required maxLength={140} value={form.itemName} onChange={(e) => edit("itemName", e.target.value)} />
            <Input label="IMEI or serial number" maxLength={80} value={form.serial} onChange={(e) => edit("serial", e.target.value)} />
            <Input label="Market value" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={form.marketValue} onChange={(e) => edit("marketValue", e.target.value)} />
            <Input label="Principal" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={form.principal} onChange={(e) => edit("principal", e.target.value)} />
            {list && <Input type="date" label="Redemption deadline" required min={list.today}
              value={form.dueDate || pawnDueDate(list.today, list.terms.termDays)} onChange={(e) => edit("dueDate", e.target.value)} />}
          </div>
          {maximum !== null && <p className={tooHigh ? "text-sm text-red-600 dark:text-red-400" : "text-sm text-gray-500 dark:text-zinc-400"}><span>Maximum advance</span> {fmtMoneyPlain(maximum, payout?.currency)}</p>}
          {list && <dl className="grid grid-cols-2 gap-1 text-sm text-gray-600 dark:text-zinc-400">
            <dt>Early redemption</dt><dd>{list.terms.earlyRateBps / 100}% · <span>Through day</span> {list.terms.earlyDays}</dd>
            <dt>Monthly interest</dt><dd>{list.terms.monthlyRateBps / 100}%</dd>
          </dl>}
          <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300">
            <span>Condition and faults found</span>
            <textarea required maxLength={1500} rows={3} value={form.condition} onChange={(e) => edit("condition", e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm leading-snug outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:focus:ring-brand-500/25" />
          </label>
          <Select label="Payout wallet" required value={form.walletId} onChange={(e) => edit("walletId", e.target.value)}>
            <option value="">Choose wallet</option>
            {wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {wallet.currency} · {me?.branches.find((branch) => branch.id === wallet.branchId)?.name}</option>)}
          </Select>
          {savingError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{savingError}</p>}
          <div className="flex justify-end border-t border-gray-100 pt-2 dark:border-night-750"><Button type="submit" disabled={busy || tooHigh}>Accept pawn</Button></div>
        </form>
      </Modal>

      <Modal open={Boolean(action)} onClose={() => { if (!busy) setAction(null); }} title={action ? ACTION_TITLE[action.kind] : ""}>
        {action && <form className="space-y-2" onSubmit={submitAction}>
          <p className="font-medium">{action.pawn.txnNo} · {action.pawn.itemName}</p>
          {collectingInterest && <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums">
              <dt>Redemption deadline</dt><dd>{deadline}</dd>
              <dt>Interest due</dt><dd>{fmtMoneyPlain(interestDue, collectingInterest.currency)}</dd>
              {advanceCredit > 0n && <><dt>Prepaid interest</dt><dd>{fmtMoneyPlain(advanceCredit, collectingInterest.currency)}</dd></>}
            </dl>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-36 flex-1">
                <Input label="Payment amount" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} />
              </div>
              <Button variant="secondary" disabled={busy || interestDue === 0n} onClick={() => setPaymentAmount(minorToDecimalString(interestDue))}>Full interest</Button>
              <Button variant="secondary" disabled={busy || interestDue === 0n} onClick={() => setPaymentAmount(minorToDecimalString((interestDue + 1n) / 2n))}>Half interest</Button>
            </div>
            {payment && <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums">
              <dt>Applied to interest</dt><dd>{fmtMoneyPlain(payment.applied, collectingInterest.currency)}</dd>
              <dt>Remaining interest</dt><dd>{fmtMoneyPlain(interestDue - payment.applied, collectingInterest.currency)}</dd>
              {payment.credit > 0n && <><dt>Prepaid interest after payment</dt><dd>{fmtMoneyPlain(advanceCredit + payment.credit, collectingInterest.currency)}</dd></>}
            </dl>}
          </>}
          {action.kind === "REDEEM" && redemption && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums">
              <dt>Remaining principal</dt><dd>{fmtMoneyPlain(redemption.balance, action.pawn.currency)}</dd>
              <dt>Interest</dt><dd>{fmtMoneyPlain(redemption.currentInterest, action.pawn.currency)}</dd>
              <dt>Total to collect</dt><dd className="font-semibold">{fmtMoneyPlain(redemption.balance + redemption.currentInterest, action.pawn.currency)}</dd>
              {redemption.refundCredit + redemption.refundInterest > 0n && <><dt>Interest refund</dt><dd>{fmtMoneyPlain(redemption.refundCredit + redemption.refundInterest, action.pawn.currency)}</dd></>}
            </dl>
          )}
          {renewal && <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums">
              <dt>Redemption deadline</dt><dd>{deadline}</dd>
              <dt>New redemption deadline</dt><dd className="font-semibold">{renewal.deadline}</dd>
              <dt>Interest due</dt><dd>{fmtMoneyPlain(renewal.interest, action.pawn.currency)}</dd>
            </dl>
            {renewal.interest > 0n && <fieldset className="space-y-1 rounded-lg border border-gray-300 p-2.5 text-sm dark:border-night-700">
              <legend className="px-1 font-medium">Interest payment</legend>
              <label className="flex min-h-9 cursor-pointer items-center gap-2 leading-snug">
                <input type="radio" name="renewal-payment" checked={payInterest} onChange={() => setPayInterest(true)} />
                <span>Collect interest now</span>
              </label>
              <label className="flex min-h-9 cursor-pointer items-center gap-2 leading-snug">
                <input type="radio" name="renewal-payment" checked={!payInterest} onChange={() => setPayInterest(false)} />
                <span>Add unpaid interest to the balance</span>
              </label>
            </fieldset>}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums">
              <dt>Collect today</dt><dd>{fmtMoneyPlain(payInterest ? renewal.interest : 0n, action.pawn.currency)}</dd>
              <dt>Balance after renewal</dt><dd>{fmtMoneyPlain(renewedBalance, action.pawn.currency)}</dd>
              <dt>Interest for next month</dt><dd>{fmtMoneyPlain(nextInterest, action.pawn.currency)}</dd>
              {nextCredit.applied > 0n && <>
                <dt>Prepaid interest used</dt><dd>{fmtMoneyPlain(nextCredit.applied, action.pawn.currency)}</dd>
                <dt>Remaining interest</dt><dd>{fmtMoneyPlain(nextInterest - nextCredit.applied, action.pawn.currency)}</dd>
              </>}
            </dl>
          </>}
          {chooseWallet && (
            <Select label={action.kind === "FORFEIT" ? "Refund wallet" : "Receiving wallet"} required value={receiveWallet} onChange={(e) => setReceiveWallet(e.target.value)}>
              <option value="">Choose wallet</option>
              {eligibleWallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {wallet.currency}</option>)}
            </Select>
          )}
          {action.kind === "FORFEIT" && <>
            <p className="text-sm">Mark this overdue item as forfeited. This closes the pawn.</p>
            {advanceCredit > 0n && <p className="text-sm"><span>Interest refund</span> · {fmtMoneyPlain(advanceCredit, action.pawn.currency)}</p>}
            <Input label="Reason" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </>}
          {savingError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{savingError}</p>}
          <div className="flex justify-end border-t border-gray-100 pt-2 dark:border-night-750"><Button type="submit" disabled={busy || Boolean(collectingInterest && !payment)} variant={action.kind === "FORFEIT" ? "danger" : "primary"}>{ACTION_TITLE[action.kind]}</Button></div>
        </form>}
      </Modal>

      <Modal open={Boolean(voucher)} onClose={() => setVoucher(null)} title="Pawn voucher" footer={
        <Button onClick={() => {
          if (printable.current) void printElement(printable.current).catch((error: Error) => push(error.message, "error"));
        }}>Print voucher</Button>
      }>
        {voucher && <PawnVoucher pawn={voucher} shopName={me?.business?.name} shopPhone={me?.business?.phone}
            branch={me?.branches.find((branch) => branch.id === voucher.branchId)?.name}
            printableRef={printable} />}
      </Modal>
      {slip && <PawnPaymentSlipDialog pawn={slip.pawn} transaction={slip.transaction}
        branchName={me?.branches.find((branch) => branch.id === slip.pawn.branchId)?.name}
        historyHref={`/items/pawns/${encodeURIComponent(slip.pawn.id)}/transactions`} onClose={() => setSlip(null)} />}
    </div>
  );
}
