"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, ChevronRight, MessageSquare } from "lucide-react";
import { MaharLogo } from "@/components/MaharLogo";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, Card, Input, Modal, Table } from "@/components/ui";
import { PartnerInvoiceModal, PartnerSettlementSlip, unpaidPartnerInvoiceNo } from "@/components/PartnerInvoice";
import { minorToDecimalString, toMinor } from "@/lib/money";
import { downloadCsv } from "@/lib/csv";
import { todayBusinessDate } from "@/lib/dates";
import { MAX_PARTNER_INTAKE_BATCH, partnerCommentsByVoucher, partnerMonthlyMargins, partnerPriceMargin, partnerShopSlug, portalNeedsDecision, portalReceiptTotal, portalRowFilter, type PortalFilter, type PortalReceipt, type PublicPartnerPortal } from "@/lib/partnerPortal";
import { partnerPortalCsv } from "@/lib/partnerPortalCsv";

const validPrice = (value: string) => !value.trim() || /^\d{1,15}(\.\d{1,2})?$/.test(value.trim());
const newIntakeItem = () => ({ requestId: crypto.randomUUID(), model: "", owner: "", issue: "", price: "", comment: "" });
type IntakeItem = ReturnType<typeof newIntakeItem>;
const repairFilters: { id: PortalFilter; label: string }[] = [
  { id: "active", label: "ပြင်ရန်" },
  { id: "repaired", label: "ပြင်ပြီး" },
  { id: "collected", label: "ယူပြီး" },
  { id: "settled", label: "ရှင်းပြီး" },
  { id: "all", label: "အားလုံး" },
];

async function fetchPortal(path: string, body?: Record<string, unknown>): Promise<PublicPartnerPortal> {
  const response = await fetch(path, {
    cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Partner link not found");
  return result.data as PublicPartnerPortal;
}

export function PartnerRepairPortal({ token, shop }: { token: string; shop?: string }) {
  const [record, setRecord] = useState<PublicPartnerPortal | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<IntakeItem[] | null>(null);
  const [priceDraft, setPriceDraft] = useState<{ no: string; price: string; comment: string; commentId: string } | null>(null);
  const [openReceipt, setOpenReceipt] = useState<PortalReceipt | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [filter, setFilter] = useState<PortalFilter | "action">("active");
  const [marginOpen, setMarginOpen] = useState(false);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [editingDecisionNote, setEditingDecisionNote] = useState<string | null>(null);
  const [decisionNotice, setDecisionNotice] = useState("");
  const version = useRef(0);
  const submitting = useRef(false);
  const endpoint = `/api/public/partner-repairs/${encodeURIComponent(token)}${shop ? `?shop=${encodeURIComponent(shop)}` : ""}`;

  const load = useCallback(async (isCurrent: () => boolean) => {
    if (submitting.current) return;
    const request = ++version.current;
    try {
      const data = await fetchPortal(endpoint);
      if (!isCurrent() || request !== version.current) return;
      setRecord(data);
      setError("");
    } catch (error) {
      if (!isCurrent() || request !== version.current) return;
      setRecord(null);
      setError(error instanceof Error ? error.message : "Partner link not found");
    }
  }, [endpoint]);

  useEffect(() => {
    let active = true;
    const refresh = () => { if (!document.hidden) void load(() => active); };
    const initial = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  async function submit(body: Record<string, unknown>, onSaved?: () => void) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    ++version.current;
    try {
      const data = await fetchPortal(endpoint, body);
      setRecord(data);
      setError("");
      onSaved?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Failed");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function updateIntakeItem(id: string, patch: Partial<IntakeItem>) {
    setDraft((items) => items?.map((item) => item.requestId === id ? { ...item, ...patch } : item) ?? null);
  }

  const validIntake = draft?.every(({ model, issue, comment, price }) => model.trim() && (issue.trim() || comment.trim()) && validPrice(price));
  const receiptByVoucher = new Map(record?.receipts.flatMap((receipt) => receipt.lines.map(({ no }) => [no, receipt] as const)));
  const dueRows = record?.rows.filter((row) => row.due && !receiptByVoucher.has(row.no)) ?? [];
  const actionRows = record?.rows.filter(portalNeedsDecision) ?? [];
  const visibleRows = filter === "action" ? actionRows : record?.rows.filter((row) => filter === "all" || portalRowFilter(row, receiptByVoucher.has(row.no)) === filter) ?? [];
  const visibleRequests = filter === "active" || filter === "all" ? record?.requests ?? [] : [];
  const hasApprovals = visibleRows.some(portalNeedsDecision);
  const priceRow = record?.rows.find((row) => row.no === priceDraft?.no);
  const commentsByVoucher = partnerCommentsByVoucher(record?.comments ?? []);
  const repairComments = priceRow ? commentsByVoucher.get(priceRow.no) ?? [] : [];
  const monthlyMargins = marginOpen && record ? partnerMonthlyMargins(record.rows) : [];
  const priceQuote = priceRow?.status === "ပြင်မရ" || priceRow?.status === "အတည်မပြု" ? undefined : priceRow?.fee;
  const draftPrice = priceDraft?.price.trim();
  const margin = draftPrice && validPrice(draftPrice) ? partnerPriceMargin(toMinor(draftPrice).toString(), priceQuote) : null;

  return (
    <main className="partner-shops mx-auto w-full min-w-0 max-w-5xl space-y-3 p-3 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MaharLogo size={38} className="rounded-lg bg-white" />
          <div><h1 className="text-base font-semibold">{record?.partner ?? "Partner Repairs"}</h1>{record && <p className="text-xs text-gray-500">Partner Repairs</p>}</div>
        </div>
        {record && <div className="flex flex-wrap items-center gap-1.5">
          {(record.rows.length > 0 || record.requests.length > 0) && <Button size="sm" variant="secondary" onClick={() => downloadCsv(
            `${partnerShopSlug(record.partner)}-repairs-${todayBusinessDate()}.csv`, partnerPortalCsv(record),
          )}>CSV ထုတ်မည်</Button>}
          <Button size="sm" variant="secondary" onClick={() => setMarginOpen(true)}>လစဉ် အမြတ်</Button>
          <Button size="sm" onClick={() => setDraft([newIntakeItem()])}>ပြင်ရန် အပ်မည်</Button>
        </div>}
      </header>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      {decisionNotice && <p role="status" className="text-xs text-gray-600 dark:text-gray-300">{decisionNotice}</p>}
      {record && <>
        <Card className="flex items-center justify-between gap-2 py-2">
          <span className="text-xs font-medium text-gray-600 dark:text-gray-300">ငွေရှင်းရန် စုစုပေါင်း</span>
          <span className="flex items-center gap-2">
            <b className="text-sm tabular-nums text-gray-900 dark:text-gray-100">{fmtMoney(record.amountDue, record.currency)}</b>
            {dueRows.length > 0 && <Button size="sm" variant="secondary" onClick={() => setInvoiceOpen(true)}>Invoice ကြည့်မည်</Button>}
          </span>
        </Card>
        <div aria-live="polite">
          {actionRows.length > 0 && <button type="button" aria-pressed={filter === "action"} onClick={() => setFilter("action")}
            className="flex min-h-9 w-full items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-left text-xs font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-600 aria-pressed:border-amber-400 dark:border-amber-900 dark:bg-amber-950/70 dark:text-amber-200 dark:hover:bg-amber-950 dark:aria-pressed:border-amber-700">
            <Bell size={15} aria-hidden="true" />
            <span className="flex-1">အဖြေပေးရန်</span>
            <span className="rounded bg-amber-100 px-1.5 py-0.5 tabular-nums dark:bg-amber-900">{actionRows.length}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>}
        </div>
        <div className="flex flex-wrap gap-1">
          {repairFilters.map(({ id, label }) => (
            <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}
              className={`min-h-8 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-600 ${filter === id ? "bg-brand-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"}`}>
              {label}
            </button>
          ))}
        </div>
        {visibleRequests.map((request) => <Card key={request.requestId} className="text-sm">
          <b>{request.model}</b>
          {request.issue && <p>{request.issue}</p>}
          {request.comment && <p className="whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-300">{request.comment}</p>}
          <p className="text-xs text-gray-500">လက်ခံစစ်ဆေးရန် · {fmtDate(request.at)}</p>
        </Card>)}
        {visibleRows.length > 0 && <Table grid dense csv={false} headers={["ဘောင်ချာ / အပ်ရက်", "ပိုင်ရှင် / မော်ဒယ်", "ပြင်ဆင်မှု", "အခြေအနေ", "ပြင်ခ", "လာယူရက်", "ငွေရှင်းမှု", ...(hasApprovals ? [""] : [])]} rightAlign={[4]}>
          {visibleRows.map((row) => {
            const rowMargin = row.status === "ပြင်မရ" || row.status === "အတည်မပြု" ? null : partnerPriceMargin(row.customerPrice, row.fee);
            const latestComment = commentsByVoucher.get(row.no)?.at(-1)?.text;
            const needsDecision = portalNeedsDecision(row);
            const decisionKey = `${row.no}:${row.quoteVersion}`;
            const commentOpen = editingDecisionNote === decisionKey;
            const commentValue = decisionNotes[decisionKey] ?? "";
            const commentField = `quote-note-${encodeURIComponent(row.no)}`;
            const decide = (approved: boolean) => void submit({
              action: "decide", no: row.no, quoteVersion: row.quoteVersion, approved,
              comment: commentValue.trim() || undefined,
            }, () => {
              setDecisionNotes((current) => {
                const remaining = { ...current };
                delete remaining[decisionKey];
                return remaining;
              });
              setEditingDecisionNote((current) => current === decisionKey ? null : current);
              if (filter === "action" && actionRows.length === 1) setFilter("active");
              setDecisionNotice(`${row.no} · ${approved ? "ပြင်မယ်" : "မပြင်ဘူး"}`);
            });
            return <tr key={row.no}>
            <td className="px-2 py-1.5"><button type="button" className="font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => setPriceDraft({
              no: row.no, price: row.customerPrice === undefined ? "" : minorToDecimalString(BigInt(row.customerPrice)),
              comment: "", commentId: crypto.randomUUID(),
            })}>{row.no}</button><p className="text-xs">{fmtDate(row.receivedAt)}</p></td>
            <td className="px-2 py-1.5">{row.owner && <b>{row.owner}</b>}<p>{row.model}</p></td>
            <td className="px-2 py-1.5">{row.work}</td>
            <td className="px-2 py-1.5">
              {needsDecision
                ? <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/70 dark:text-amber-200">
                  <span className="size-1.5 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />အဖြေပေးရန်
                </span>
                : row.status}
              {!needsDecision && latestComment && <p className="mt-0.5 max-w-44 truncate text-[11px] text-gray-500" title={latestComment}>{latestComment}</p>}
            </td>
            <td className="px-2 py-1.5 text-right">
              {row.fee !== undefined ? fmtMoney(row.fee, record.currency) : "—"}
              {rowMargin !== null && <p className="text-[11px] text-gray-600 dark:text-gray-300">{row.deliveredAt ? "အမြတ်" : "ခန့်မှန်းအမြတ်"} · {fmtMoney(rowMargin, record.currency)}</p>}
            </td>
            <td className="px-2 py-1.5">{row.deliveredAt ? fmtDate(row.deliveredAt) : "—"}</td>
            <td className="px-2 py-1.5">{receiptByVoucher.has(row.no) ? "ရှင်းပြီး" : row.due ? "မရှင်းရသေး" : "—"}</td>
            {hasApprovals && <td className="px-2 py-1.5 align-middle">
              {needsDecision && <div className="w-max space-y-1.5">
                <div className="flex items-center gap-0.5">
                  <button type="button" disabled={busy} onClick={() => decide(true)}
                    className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-950">
                    <Check size={14} aria-hidden="true" />ပြင်မယ်
                  </button>
                  <button type="button" disabled={busy} onClick={() => decide(false)}
                    className="min-h-8 rounded-md px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-gray-100">မပြင်ဘူး</button>
                  <button type="button" disabled={busy} aria-label={`${row.no} မှတ်ချက်`} title="မှတ်ချက်" aria-expanded={commentOpen}
                    aria-controls={commentOpen ? commentField : undefined}
                    onClick={() => setEditingDecisionNote(commentOpen ? null : decisionKey)}
                    className={`relative inline-grid size-8 place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50 ${commentOpen || commentValue.trim() ? "bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300" : "text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"}`}>
                    <MessageSquare size={15} aria-hidden="true" />
                    {(commentValue.trim() || latestComment) && <span className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-brand-500" aria-hidden="true" />}
                  </button>
                </div>
                {commentOpen && <div id={commentField} className="w-48 space-y-1">
                  {latestComment && <p className="whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-300">{latestComment}</p>}
                  <textarea rows={2} aria-label="ဆုံးဖြတ်ချက် မှတ်ချက်" placeholder="မှတ်ချက်ရေးရန်" maxLength={800} value={commentValue} disabled={busy}
                    className="block w-full resize-y rounded-md border border-gray-300 bg-white px-2 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-800"
                    onChange={(event) => {
                      const value = event.target.value;
                      setDecisionNotes((current) => ({ ...current, [decisionKey]: value }));
                    }} />
                </div>}
              </div>}
            </td>}
          </tr>;
          })}
        </Table>}
        {visibleRequests.length === 0 && visibleRows.length === 0 && <p className="py-3 text-center text-sm text-gray-500 dark:text-gray-400">
          {filter === "action" ? "အဖြေပေးရန် မရှိပါ။" : "စာရင်းမရှိသေးပါ။"}
        </p>}
        {(filter === "settled" || filter === "all") && record.receipts.length > 0 && <section className="space-y-1.5">
          <h2 className="text-sm font-semibold">ငွေရှင်းစလစ်များ</h2>
          {record.receipts.map((receipt) => <Card key={receipt.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div><b>{receipt.id} · {fmtMoney(portalReceiptTotal(receipt), record.currency)}</b><p className="text-xs text-gray-500">{fmtDate(receipt.paidAt)} · {receipt.lines.length} ခု</p></div>
            <Button size="sm" variant="secondary" onClick={() => setOpenReceipt(receipt)}>Invoice ကြည့်မည်</Button>
          </Card>)}
        </section>}
      </>}
      <Modal open={!!draft} onClose={() => setDraft(null)} title="ပြင်ရန် အပ်မည်" footer={
        <Button disabled={busy || !validIntake} onClick={() => {
          if (!draft) return;
          const items = draft.map(({ price, comment, ...item }) => ({
            ...item, customerPrice: price.trim() ? toMinor(price).toString() : undefined, comment: comment.trim() || undefined,
          }));
          void submit({ action: "intake-batch", items }, () => setDraft(null));
        }}>ပြင်ရန် ပို့မည်</Button>
      }>
        {draft && <div className="space-y-3">
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
          {draft.map((item, index) => <fieldset key={item.requestId} disabled={busy}
            className="space-y-2 rounded-lg border border-gray-200 p-2.5 dark:border-gray-700">
            <legend className="px-1 text-xs font-semibold">ဖုန်း {index + 1}</legend>
            {draft.length > 1 && <div className="flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => setDraft(draft.filter(({ requestId }) => requestId !== item.requestId))}>ဖယ်မည်</Button>
            </div>}
            <div className="grid gap-2 sm:grid-cols-2">
              <Input label="Phone Model" maxLength={160} value={item.model} onChange={(event) => updateIntakeItem(item.requestId, { model: event.target.value })} />
              <Input label="ဖုန်းပိုင်ရှင်" maxLength={160} value={item.owner} onChange={(event) => updateIntakeItem(item.requestId, { owner: event.target.value })} />
            </div>
            <Input label="တွေ့ရတဲ့ ချို့ယွင်းချက်" maxLength={800} value={item.issue} onChange={(event) => updateIntakeItem(item.requestId, { issue: event.target.value })} />
            <label className="block text-xs font-medium">
              ဖုန်းအတွက် မှတ်ချက်
              <textarea rows={2} maxLength={800} value={item.comment}
                className="mt-1 block min-h-16 w-full rounded-md border border-gray-300 bg-white px-2.5 py-2 text-sm dark:border-gray-700 dark:bg-gray-800"
                onChange={(event) => updateIntakeItem(item.requestId, { comment: event.target.value })} />
            </label>
            <Input label="ဖောက်သည်ဈေး (ရွေးချယ်နိုင်)" inputMode="decimal" maxLength={18} value={item.price}
              onChange={(event) => updateIntakeItem(item.requestId, { price: event.target.value })} />
          </fieldset>)}
          {draft.length < MAX_PARTNER_INTAKE_BATCH && <Button size="sm" variant="secondary" disabled={busy}
            onClick={() => setDraft([...draft, newIntakeItem()])}>ဖုန်း ထပ်ထည့်မည်</Button>}
        </div>}
      </Modal>
      <Modal open={!!priceDraft} onClose={() => setPriceDraft(null)} title={priceDraft?.no ?? ""} footer={
        <Button disabled={busy || !priceDraft || !validPrice(priceDraft.price)} onClick={() => {
          if (!priceDraft) return;
          const amount = priceDraft.price.trim() ? toMinor(priceDraft.price).toString() : null;
          void submit({ action: "customer-price", no: priceDraft.no, amount }, () => setPriceDraft(null));
        }}>သိမ်းမည်</Button>
      }>
        {priceRow && priceDraft && record && <div className="space-y-2">
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
          <b>{priceRow.model}</b>
          {priceQuote !== undefined && <p className="text-sm">ဆိုင်ဈေး (Mahar ပြင်ခ) · {fmtMoney(priceQuote, record.currency)}</p>}
          <Input label="ဖောက်သည်ဈေး (ရွေးချယ်နိုင်)" inputMode="decimal" maxLength={18} value={priceDraft.price}
            onChange={(event) => setPriceDraft({ ...priceDraft, price: event.target.value })} />
          {margin !== null && <p className="text-sm"><span>{priceRow.deliveredAt ? "Partner အမြတ်" : "Partner ခန့်မှန်းအမြတ်"}</span> · <b>{fmtMoney(margin, record.currency)}</b></p>}
          <section className="space-y-2 border-t border-gray-200 pt-2 dark:border-gray-800">
            {repairComments.length > 0 && <ul className="space-y-2 text-sm">
              {repairComments.map((comment) => <li key={comment.id}>
                <p className="whitespace-pre-wrap break-words">{comment.text}</p>
                <p className="text-xs text-gray-500">{fmtDateTime(comment.at)}</p>
              </li>)}
            </ul>}
            <label className="block text-xs font-medium">
              Partner မှတ်ချက်
              <textarea rows={2} maxLength={800} value={priceDraft.comment}
                className="mt-1 block min-h-16 w-full rounded-md border border-gray-300 bg-white px-2.5 py-2 text-sm dark:border-gray-700 dark:bg-gray-800"
                onChange={(event) => setPriceDraft({ ...priceDraft, comment: event.target.value })} />
            </label>
            {priceDraft.comment.trim() && <div className="flex justify-end">
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
                void submit({ action: "comment", no: priceDraft.no, id: priceDraft.commentId, text: priceDraft.comment.trim() }, () => {
                  setPriceDraft((current) => current?.commentId === priceDraft.commentId ? { ...current, comment: "", commentId: crypto.randomUUID() } : current);
                });
              }}>မှတ်ချက် ပို့မည်</Button>
            </div>}
          </section>
        </div>}
      </Modal>
      <Modal open={marginOpen} onClose={() => setMarginOpen(false)} title="လစဉ် အမြတ်" wide>
        {record && <>
          <p className="mb-2 text-xs text-gray-500">ယူပြီးသော ဖုန်းများ · လာယူရက်အလိုက်</p>
          {monthlyMargins.length ? <Table grid dense csv={false}
            headers={["လ", "တွက်ထားသော အလုပ်", "ဖောက်သည်ဈေး မပြည့်", "ဖောက်သည်ဈေး", "ဆိုင်ဈေး", "အမြတ်"]} rightAlign={[1, 2, 3, 4, 5]}>
            {monthlyMargins.map((month) => <tr key={month.month}>
              <td className="px-2 py-1.5 font-medium">{month.month}</td>
              <td className="px-2 py-1.5 text-right">{month.count}</td>
              <td className="px-2 py-1.5 text-right">{month.missing}</td>
              <td className="px-2 py-1.5 text-right">{month.count ? fmtMoney(month.customer, record.currency) : "—"}</td>
              <td className="px-2 py-1.5 text-right">{month.count ? fmtMoney(month.shop, record.currency) : "—"}</td>
              <td className="px-2 py-1.5 text-right font-semibold">{month.count ? fmtMoney(month.margin, record.currency) : "—"}</td>
            </tr>)}
          </Table> : <p className="py-2 text-sm text-gray-500">ယူပြီးတဲ့ အလုပ် မရှိသေးပါ။</p>}
        </>}
      </Modal>
      {record && invoiceOpen && <PartnerInvoiceModal onClose={() => setInvoiceOpen(false)} invoice={{
        invoiceNo: unpaidPartnerInvoiceNo(record.partner),
        issuedAt: new Date().toISOString(),
        partner: record.partner,
        status: "unpaid",
        currency: record.currency,
        lines: dueRows.map((row) => ({
          no: row.no, receivedAt: row.receivedAt, deliveredAt: row.deliveredAt,
          owner: row.owner || undefined, model: row.model, repair: row.work || undefined,
          amount: row.due ?? "0",
        })),
        shop: record.shop ?? { name: "Mahar Shwe Mobile" },
      }} />}
      {record && openReceipt && <PartnerSettlementSlip receipt={openReceipt} partner={record.partner} currency={record.currency} shop={record.shop} onClose={() => setOpenReceipt(null)} />}
    </main>
  );
}
