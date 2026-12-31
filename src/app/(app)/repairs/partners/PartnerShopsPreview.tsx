"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, MoreHorizontal, Plus, X } from "lucide-react";
import { useAuth, useCurrency } from "@/components/AppShell";
import { ActionsMenu } from "@/components/ActionsMenu";
import { PageHeader } from "@/components/PageHeader";
import { RepairCostLines } from "@/components/RepairCostLines";
import { RepairPartPicker } from "@/components/RepairPartPicker";
import { PartnerInvoiceModal, PartnerSettlementSlip, unpaidPartnerInvoiceNo } from "@/components/PartnerInvoice";
import { Button, Card, Empty, Input, Modal, Select, cn, useToast } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { api } from "@/lib/client";
import Link from "next/link";
import { isDeviceShop } from "@/lib/device";
import { businessDateOf, isValidMonth, monthRangeUtc, todayBusinessDate } from "@/lib/dates";
import { partnerSettlementSummary } from "@/lib/partnerSettlementSummary";
import type { PartnerExport } from "@/lib/partnerShopExport";
import { partnerCommentsByVoucher, partnerShopSlug, portalIntakeComment, portalReceiptWithDetails, type PortalComment, type PortalReceipt, type PortalSession } from "@/lib/partnerPortal";
import { partnerJobPayment, partnerPortalRows, partnerSheetFilter, partnerSheetTotals, partnerStatusLabels as stateLabels, portalQuoteVersion, type PartnerWorkspace } from "@/lib/partnerWorkspace";
import { toMinor } from "@/lib/money";
import { costLineError, linesTotalMinor, minorToInput, newCostItemId, pickedParts, type CostDraft } from "@/lib/repairCostItems";
import { matchesWords } from "@/lib/searchWords";

type Partner = { name: string; contact: string; portalId?: string };
type Status = keyof typeof stateLabels;
const statusColors: Partial<Record<Status, string>> = {
  CANNOT_REPAIR: "bg-red-100 text-red-800 dark:bg-red-500/10 dark:text-red-300",
  DONE: "bg-brand-100 text-brand-800 dark:bg-brand-500/10 dark:text-brand-300",
  APPROVED: "bg-orange-100 text-orange-800 dark:bg-orange-500/10 dark:text-orange-300",
  READY_TO_START: "bg-orange-100 text-orange-800 dark:bg-orange-500/10 dark:text-orange-300",
  IN_PROGRESS: "bg-orange-100 text-orange-800 dark:bg-orange-500/10 dark:text-orange-300",
  WAITING: "bg-amber-100 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300",
};
type Work = { id: string; name: string };
type Tech = { id: string; name: string };
type ApprovalMethod = "PARTNER" | "PHONE" | "MESSAGE" | "OTHER";
const approvalLabels: Record<ApprovalMethod, string> = {
  PARTNER: "Partner Link", PHONE: "ဖုန်းခေါ်ဆိုမှု", MESSAGE: "မက်ဆေ့ချ်", OTHER: "အခြား",
};

type Job = {
  no: string;
  shop: string;
  model: string;
  owner: string;
  request?: string;
  notes?: string;
  work: Work[];
  parts: CostDraft[];
  quote: string;
  customerPrice?: string;
  approvalRequired: boolean;
  status: Status;
  receivedAt: string;
  deliveredAt?: string;
  receipt?: string;
  paidNote?: string;
  returnOf?: string;
  quoteRequestedAt?: string;
  approval?: { method: ApprovalMethod; contact: string; note: string; at: string };
  technician?: Tech;
  deletedAt?: string;
  portalRequestId?: string;
  partnerComments?: PortalComment[];
};

type Editor = { kind: "intake" | "details" | "return"; draft: Job };
type ReceiptLine = PortalReceipt["lines"][number];
type Receipt = { id: string; shop: string; lines: ReceiptLine[]; amount: string; wallet: string; paidAt: string };
type WalletChoice = { id: string; name: string; branchId: string; currency: string; active: boolean };
type LinkResult = PortalSession & { workspace?: PartnerWorkspace };
const filters = ["အားလုံး", "ပြင်ရန်", "အတည်ပြုရန်", "ပြင်ပြီး မယူရသေး", "ယူပြီး မရှင်းရသေး", "ရှင်းပြီး"] as const;
type Filter = (typeof filters)[number];

function newJob(no: string, shop: string, model: string, status: Status): Job {
  return { no, shop, model, owner: "", work: [], parts: [], quote: "", approvalRequired: true, status, receivedAt: new Date().toISOString() };
}

function isUnpaid(job: Job) {
  return partnerJobPayment(job) === "due";
}


function showsQuote(job: Job, partnerView: boolean) {
  return !partnerView || (job.status !== "REQUESTED" && job.status !== "CHECKING");
}

/** Sheet imports sometimes put a pickup date in the technician column; never show that as a name. */
function techName(job: Job): string {
  const name = job.technician?.name?.trim() ?? "";
  if (!name) return "";
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(name) || /^\d{4}-\d{2}-\d{2}/.test(name)) return "";
  return name;
}

function statusLabel(job: Job, partnerView: boolean) {
  if (job.status === "WAITING" && !partnerView) return "Partner အဖြေစောင့်နေ";
  return stateLabels[job.status];
}

function statusClass(status: Status) {
  return cn(
    "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-tight [word-break:keep-all]",
    statusColors[status] ?? "bg-gray-100 text-gray-700 dark:bg-night-800 dark:text-zinc-300",
  );
}

function canDeleteJob(job: Job) {
  return !job.receipt && !job.deliveredAt && !job.technician &&
    (job.status === "REQUESTED" || job.status === "CHECKING" || job.status === "WAITING");
}

function canEditJobDetails(job: Job) {
  return !job.deliveredAt && !["DONE", "CANNOT_REPAIR", "DECLINED"].includes(job.status);
}

function inFilter(job: Job, filter: Filter) {
  switch (filter) {
    case "အတည်ပြုရန်": return job.status === "WAITING";
    case "ပြင်ရန်": return partnerSheetFilter(job, "repair");
    case "ပြင်ပြီး မယူရသေး": return partnerSheetFilter(job, "doneWaitingPickup");
    case "ယူပြီး မရှင်းရသေး": return partnerSheetFilter(job, "collectedUnpaid");
    case "ရှင်းပြီး": return partnerSheetFilter(job, "paid");
    default: return true;
  }
}

export function partnerSlug(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function PartnerShopsPreview({ initialPartnerSlug }: { initialPartnerSlug?: string } = {}) {
  const { defaultBranchId, phoneShop, featureEnabled, hasPerm, me } = useAuth();
  const currency = useCurrency();
  const { push } = useToast();
  const [partners, setPartners] = useState<Partner[]>([]);
  const [shop, setShop] = useState("");
  const [partnerDraft, setPartnerDraft] = useState<Partner | null>(null);
  const [partnerView, setPartnerView] = useState(false);
  const [filter, setFilter] = useState<Filter>("အားလုံး");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  useEffect(() => {
    const fit = () => setPageSize(window.innerWidth < 640 ? 10 : window.innerWidth < 1024 ? 20 : window.innerWidth < 1440 ? 30 : 50);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // A new filter starts again at page 1 (adjusted during render, not in an effect).
  const pageResetKey = JSON.stringify([filter, shop, query, partnerView, pageSize]);
  const [prevPageResetKey, setPrevPageResetKey] = useState(pageResetKey);
  if (prevPageResetKey !== pageResetKey) {
    setPrevPageResetKey(pageResetKey);
    setPage(1);
  }
  const [jobs, setJobs] = useState<Job[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [posApproval, setPosApproval] = useState<{ job: Job; method: Exclude<ApprovalMethod, "PARTNER">; contact: string; note: string; techId: string } | null>(null);
  const [assignment, setAssignment] = useState<{ job: Job; techId: string } | null>(null);
  const [technicians, setTechnicians] = useState<Tech[] | null>(null);
  const [activeJobNo, setActiveJobNo] = useState<string | null>(null);
  const [deletingJob, setDeletingJob] = useState<Job | null>(null);
  const [settling, setSettling] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [editingCost, setEditingCost] = useState<{ no: string; value: string } | null>(null);
  const [wallet, setWallet] = useState("");
  const [wallets, setWallets] = useState<WalletChoice[]>([]);
  const [settlementBusy, setSettlementBusy] = useState(false);
  const paymentRequest = useRef<{ key: string; id: string } | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [receiptOpen, setReceiptOpen] = useState<Receipt | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportMonth, setReportMonth] = useState("");
  const [exporting, setExporting] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  const [portalBusy, setPortalBusy] = useState(false);
  const [portalUrl, setPortalUrl] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const storageKey = me?.user.id && defaultBranchId ? `${me.user.id}:${defaultBranchId}` : "";
  const branchQuery = `?branchId=${encodeURIComponent(defaultBranchId ?? "")}`;
  const workspaceUrl = "/api/v1/repairs/partners/workspace" + branchQuery;
  const portalEndpoint = "/api/v1/repairs/partners/portal" + branchQuery;
  const revision = useRef(0);
  const saved = useRef("");
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [workspaceError, setWorkspaceError] = useState("");
  const draftKey = useMemo(() => JSON.stringify({ partners, jobs }), [partners, jobs]);
  const eligible = phoneShop && !isDeviceShop() && featureEnabled("repair") && hasPerm("repair.view");
  const canUse = eligible && me?.partnerShops?.enabled === true;
  const canEdit = hasPerm("repair.update");
  const canViewFinance = hasPerm("report.view") && featureEnabled("reports");
  const canExport = hasPerm("report.export") && featureEnabled("reports");
  const activePartner = partners.find((entry) => entry.name === shop);
  const portalId = activePartner?.portalId;
  const sharedRowsByVoucher = useMemo(() => new Map(partnerPortalRows(jobs, shop).map((row) => [row.no, row])), [jobs, shop]);
  const saveWorkspace = useCallback(() => {
    const write = queue.current.catch(() => {}).then(async () => {
      if (draftKey === saved.current) return;
      const workspace = await api<PartnerWorkspace>(workspaceUrl, {
        method: "PUT", body: { revision: revision.current, ...JSON.parse(draftKey) },
      });
      revision.current = workspace.revision;
      saved.current = draftKey;
      setWorkspaceError("");
    });
    queue.current = write;
    return write;
  }, [draftKey, workspaceUrl]);

  const applyWorkspace = useCallback((workspace: PartnerWorkspace) => {
    revision.current = workspace.revision;
    saved.current = JSON.stringify({ partners: workspace.partners, jobs: workspace.jobs });
    setPartners(workspace.partners);
    setJobs(workspace.jobs);
    setReceipts(workspace.receipts);
    setWorkspaceError("");
  }, []);

  const approvalRequired = me?.partnerShops?.approvalRequired ?? true;

  const applyPortal = useCallback((session: Pick<PortalSession, "requests" | "decisions" | "comments">, partner: string, contact: string) => {
    const comments = partnerCommentsByVoucher(session.comments ?? []);
    setJobs((current) => {
      const requests = new Set(current.map((job) => job.portalRequestId));
      const additions = session.requests.filter((request) => !requests.has(request.requestId));
      const decisions = new Map(session.decisions.map((decision) => [decision.no, decision]));
      let changed = false;
      const updated: Job[] = current.map((job) => {
        if (job.deletedAt || job.shop !== partner) return job;
        const saved = new Set(job.partnerComments?.map((comment) => comment.id));
        const added = comments.get(job.no)?.filter((comment) => !saved.has(comment.id)) ?? [];
        if (added.length && !job.receipt) {
          job = { ...job, partnerComments: [...(job.partnerComments ?? []), ...added] };
          changed = true;
        }
        if (job.status !== "WAITING") return job;
        const decision = decisions.get(job.no);
        if (!decision || decision.quoteVersion !== portalQuoteVersion(job)) return job;
        changed = true;
        return {
          ...job, status: decision.approved ? "APPROVED" : "DECLINED",
          approval: decision.approved ? { method: "PARTNER", contact: contact || partner, at: decision.at, note: "" } : undefined,
        };
      });
      const newJobs = additions.map((request, index): Job => {
        const no = "PR-" + String(1 + current.length + index).padStart(4, "0");
        const comment = portalIntakeComment(request, no);
        return {
          ...newJob(no, partner, request.model, "REQUESTED"),
          owner: request.owner, request: request.issue, receivedAt: request.at, portalRequestId: request.requestId,
          approvalRequired, partnerComments: comment ? [comment] : undefined,
        };
      });
      return newJobs.length || changed ? [...newJobs, ...updated] : current;
    });
  }, [approvalRequired]);

  useEffect(() => {
    if (!canUse || !canEdit || !portalId || portalBusy || settlementBusy || loadedKey !== storageKey) return;
    let closed = false;
    let pending = false;
    async function sync() {
      if (closed || pending || document.hidden) return;
      pending = true;
      try {
        const session = await api<PortalSession>(portalEndpoint, {
          method: "POST", body: { action: "sync", id: portalId },
        });
        if (!closed) applyPortal(session, shop, activePartner?.contact ?? "");
      } catch {
        // Opening the link dialog reports errors and allows an immediate retry.
      } finally {
        pending = false;
      }
    }
    void sync();
    const timer = window.setInterval(sync, 5000);
    return () => { closed = true; window.clearInterval(timer); };
  }, [activePartner?.contact, applyPortal, canEdit, canUse, loadedKey, portalBusy, portalEndpoint, portalId, settlementBusy, shop, storageKey]);

  useEffect(() => {
    if (!canUse || !canEdit) return;
    api<{ serviceTechs: Tech[] }>("/api/v1/repairs/technicians")
      .then((data) => setTechnicians(data.serviceTechs)).catch(() => {});
  }, [canEdit, canUse]);

  useEffect(() => {
    if (!canUse || !storageKey) return;
    let closed = false;
    api<PartnerWorkspace>(workspaceUrl).then((workspace) => {
      if (closed) return;
      applyWorkspace(workspace);
      setShop(workspace.partners.find((partner) => partnerSlug(partner.name) === initialPartnerSlug)?.name ?? workspace.partners[0]?.name ?? "");
      setLoadedKey(storageKey);
    }).catch((error: Error) => { if (!closed) setWorkspaceError(error.message); });
    return () => { closed = true; };
  }, [applyWorkspace, canUse, initialPartnerSlug, storageKey, workspaceUrl]);

  useEffect(() => {
    if (!canUse || !canEdit || !storageKey || loadedKey !== storageKey || draftKey === saved.current || portalBusy || settlementBusy) return;
    const timer = window.setTimeout(() => {
      void saveWorkspace().catch((error: Error) => setWorkspaceError(error.message));
    }, 100);
    return () => window.clearTimeout(timer);
  }, [canEdit, canUse, draftKey, loadedKey, portalBusy, saveWorkspace, settlementBusy, storageKey]);

  useEffect(() => {
    if (!settling) return;
    let closed = false;
    api<WalletChoice[]>("/api/v1/wallets").then((choices) => {
      if (closed) return;
      const eligible = choices.filter((choice) => choice.active && choice.branchId === defaultBranchId && choice.currency === currency);
      setWallets(eligible);
      setWallet(eligible[0]?.id ?? "");
    }).catch((error: Error) => { if (!closed) push(error.message, "error"); });
    return () => { closed = true; };
  }, [currency, defaultBranchId, push, settling]);

  if (!canUse) {
    return <>
      <PageHeader title="Partner Shops" />
      <Card className="space-y-2 text-sm">
        <p>Partner Shops ပိတ်ထားပါတယ်။</p>
        {eligible && hasPerm("settings.manage") && <Link href="/settings#menu" className="font-medium text-brand-600 dark:text-brand-300">Settings ထဲတွင် ဖွင့်မည်</Link>}
      </Card>
    </>;
  }
  if (loadedKey !== storageKey || !storageKey) return <>
    <PageHeader title="Partner Shops" />
    {workspaceError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{workspaceError}</p>}
  </>;
  const shopJobs = jobs.filter((job) => !job.deletedAt && job.shop === shop);
  const partner = activePartner;
  const searching = query.trim().length > 0;
  const visible = shopJobs.filter((job) => inFilter(job, filter) && [
    job.no, job.owner, job.model, job.request, partnerView ? undefined : techName(job) || undefined, job.receipt, job.returnOf,
    ...(showsQuote(job, partnerView) ? job.work.map((line) => line.name) : []),
  ].some((value) => matchesWords(query, value)))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.no.localeCompare(a.no, undefined, { numeric: true }));
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const paged = visible.slice((safePage - 1) * pageSize, safePage * pageSize);
  const unpaid = shopJobs.filter(isUnpaid);
  const sheetTotals = partnerSheetTotals(shopJobs);
  const picked = unpaid.filter((job) => selected.includes(job.no));
  const hiddenPicked = picked.filter((job) => !visible.includes(job)).length;
  const activeJob = shopJobs.find((job) => job.no === activeJobNo);
  const canSettle = canEdit && hasPerm("income_expense.create") && hasPerm("wallet.view") && !partnerView;
  const canSelect = canEdit && !partnerView;
  const pageDue = paged.filter(isUnpaid);
  const pageDueSelected = pageDue.filter((job) => selected.includes(job.no)).length;
  const allPageDueSelected = pageDue.length > 0 && pageDueSelected === pageDue.length;
  const somePageDueSelected = pageDueSelected > 0 && !allPageDueSelected;
  const toggleSelected = (job: Job, checked: boolean) =>
    setSelected((current) => checked ? [...new Set([...current, job.no])] : current.filter((no) => no !== job.no));
  const togglePageDue = (checked: boolean) =>
    setSelected((current) => checked
      ? [...new Set([...current, ...pageDue.map((job) => job.no)])]
      : current.filter((no) => !pageDue.some((job) => job.no === no)));
  const showRowActions = !partnerView && visible.some((job) => canEdit && canEditJobDetails(job));
  const newPartnerName = partnerDraft?.name.trim().replace(/\s+/g, " ") ?? "";
  const duplicatePartner = partners.some((entry) => entry.name.toLowerCase() === newPartnerName.toLowerCase());
  const total = (list: Job[]) => list.reduce((sum, job) => sum + toMinor(job.quote), 0n);
  const display = (amount: bigint) => fmtMoney(amount, currency);
  const report = reportOpen && isValidMonth(reportMonth) ? partnerSettlementSummary(
    shopJobs.flatMap((job) => job.deliveredAt && job.status === "DONE" && job.quote
      ? [{ deliveredAt: job.deliveredAt, amount: toMinor(job.quote) }] : []),
    receipts.filter((receipt) => receipt.shop === shop),
    monthRangeUtc(reportMonth),
  ) : null;
  const change = (job: Job, patch: Partial<Job>) => setJobs((current) => current.map((other) => other.no === job.no ? { ...other, ...patch } : other));

  // Shared row controls: desktop table and mobile cards use the same handlers.
  function statusControl(job: Job) {
    if (partnerView || !canEdit) return <span className={statusClass(job.status)}>{statusLabel(job, partnerView)}</span>;
    return <>
      <select aria-label={`${job.no} ပြင်ဆင်မှုအခြေအနေ`} value={job.status}
        className={cn(statusClass(job.status), "min-h-9 max-w-32 cursor-pointer border-0 px-1 outline-none sm:min-h-0 sm:max-w-28")}
        onChange={(event) => change(job, { status: event.target.value as Status })}>
        {([...new Set<Status>(["READY_TO_START", "DONE", "CANNOT_REPAIR", "WAITING", job.status])]).map((stage) => (
          <option key={stage} value={stage}>{stage === "WAITING" ? "စောင့်ဆိုင်း (အတည်ပြု)" : stateLabels[stage]}</option>
        ))}
      </select>
      {job.status === "WAITING" && job.quoteRequestedAt && <p className="text-[11px] text-gray-500 dark:text-zinc-400">{fmtDateTime(job.quoteRequestedAt)}</p>}
    </>;
  }

  function collectedControl(job: Job) {
    if (partnerView || !canEdit) return <>{job.deliveredAt ? "ယူပြီး" : "မယူရသေး"}</>;
    return <select aria-label={`${job.no} ယူပြီး အခြေအနေ`} value={job.deliveredAt ? "collected" : "waiting"}
      className="min-h-9 cursor-pointer rounded-lg border border-gray-200 bg-transparent px-1.5 py-0.5 text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:focus:border-brand-400 sm:min-h-0"
      onChange={(event) => {
        if (event.target.value === "collected" && !(job.quote && toMinor(job.quote) > 0n)) {
          push("ကုန်ကျစရိတ် သတ်မှတ်ပြီးမှ ယူပြီး လုပ်လို့ရပါမယ်။", "error");
          return;
        }
        change(job, { deliveredAt: event.target.value === "collected" ? new Date().toISOString() : undefined });
      }}>
      <option value="waiting">မယူရသေး</option>
      <option value="collected">ယူပြီး</option>
    </select>;
  }

  function costControl(job: Job) {
    if (editingCost?.no === job.no) {
      return <input autoFocus inputMode="decimal" aria-label={`${job.no} ကုန်ကျစရိတ်`} value={editingCost.value}
        className="min-h-9 w-24 rounded-lg border border-brand-400 bg-transparent px-1.5 py-0.5 text-right text-sm tabular-nums outline-none focus:ring-2 focus:ring-brand-500/20 sm:min-h-0"
        onChange={(event) => setEditingCost({ no: job.no, value: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") setEditingCost(null);
        }}
        onBlur={() => {
          if (!editingCost || editingCost.no !== job.no) return;
          const value = editingCost.value.trim().replace(/,/g, "");
          setEditingCost(null);
          if (value === (job.quote ?? "")) return;
          if (value !== "" && !/^\d{1,13}(\.\d{1,2})?$/.test(value)) { push("ကုန်ကျစရိတ် မှားနေပါသည်။ ဂဏန်းသာ ထည့်ပါ။", "error"); return; }
          change(job, { quote: value });
        }} />;
    }
    if (!partnerView && canEdit && !job.receipt && !job.paidNote && job.status !== "CANNOT_REPAIR") {
      return <button type="button" title="နှိပ်ပြီး ပြင်မည်" className="min-h-9 cursor-pointer whitespace-nowrap px-1 tabular-nums hover:underline sm:min-h-0"
        onClick={() => setEditingCost({ no: job.no, value: job.quote ?? "" })}>
        {showsQuote(job, partnerView) && job.quote ? display(toMinor(job.quote)) : "—"}
      </button>;
    }
    return <>{job.status === "CANNOT_REPAIR" ? display(0n) : showsQuote(job, partnerView) && job.quote ? display(toMinor(job.quote)) : "—"}</>;
  }

  function paymentControl(job: Job) {
    const receipt = job.receipt ? receipts.find((entry) => entry.id === job.receipt) : undefined;
    const payment = partnerJobPayment(job);
    if (payment === "paid" && receipt) return <>ရှင်းပြီး<div className="text-[11px] tabular-nums text-gray-500 dark:text-zinc-400">{fmtDate(receipt.paidAt)} · {display(BigInt(receipt.lines.find((line) => line.no === job.no)?.amount ?? receipt.amount))}</div></>;
    if (payment === "paid") return <>ရှင်းပြီး{job.paidNote && <div className="text-[11px] text-gray-500 dark:text-zinc-400">{job.paidNote}</div>}</>;
    if (payment === "due") return <>မရှင်းရသေး<div className="text-[11px] tabular-nums text-gray-500 dark:text-zinc-400">{display(toMinor(job.quote))}</div></>;
    return <>{job.deliveredAt ? "ရှင်းရန်မရှိ" : "—"}</>;
  }

  // Standard selection: checkbox at the row's left edge, only for payment-due jobs.
  function selectionCheckbox(job: Job) {
    if (!isUnpaid(job)) return <span aria-hidden className="block min-h-9 min-w-9" />;
    return <label className="flex min-h-9 min-w-9 cursor-pointer items-center justify-center">
      <input type="checkbox" className="size-5 cursor-pointer accent-brand-600" aria-label={`ငွေရှင်းရန် ရွေးမည် ${job.no} ${job.owner}`}
        checked={selected.includes(job.no)} onChange={(event) => toggleSelected(job, event.target.checked)} />
    </label>;
  }

  async function openPartnerLink() {
    if (!partner || portalBusy) return;
    setPortalBusy(true);
    try {
      await saveWorkspace();
      const session = await api<LinkResult>(portalEndpoint, {
        method: "POST",
        body: portalId ? { action: "sync", id: portalId } : { action: "create", partner: shop, revision: revision.current },
      });
      if (session.workspace) applyWorkspace(session.workspace);
      applyPortal(session, shop, partner.contact);
      setPortalUrl(new URL(`/partner-repairs/${encodeURIComponent(partnerShopSlug(shop))}/${session.token}`, window.location.origin).href);
      setPortalOpen(true);
    } catch (error) {
      push(error instanceof Error ? error.message : "Failed", "error");
    } finally {
      setPortalBusy(false);
    }
  }

  async function revokePartnerLink() {
    if (!portalId || !window.confirm("ဒီ Partner Link ကို ပိတ်မလား။")) return;
    setPortalBusy(true);
    try {
      await saveWorkspace();
      const session = await api<LinkResult>(portalEndpoint, {
        method: "POST", body: { action: "revoke", id: portalId, revision: revision.current },
      });
      if (session.workspace) applyWorkspace(session.workspace);
      applyPortal(session, shop, partner?.contact ?? "");
      setPortalOpen(false);
      setPortalUrl("");
    } catch (error) {
      push(error instanceof Error ? error.message : "Failed", "error");
    } finally {
      setPortalBusy(false);
    }
  }

  async function exportRepairs() {
    const shopReceipts = receipts.filter((receipt) => receipt.shop === shop);
    const byId = new Map(shopReceipts.map((receipt) => [receipt.id, receipt]));
    const day = (at: string) => businessDateOf(new Date(at));
    const body: PartnerExport = {
      partner: shop,
      currency,
      jobs: shopJobs.map((job) => {
        const receipt = job.receipt ? byId.get(job.receipt) : undefined;
        return {
          received: day(job.receivedAt), no: job.no, owner: job.owner, model: job.model,
          work: job.work.map((line) => line.name).join(" · ") || job.request || "",
          status: statusLabel(job, false),
          fee: job.status === "CANNOT_REPAIR" || job.status === "DECLINED" ? "0" : job.quote ? toMinor(job.quote).toString() : null,
          delivered: job.deliveredAt ? day(job.deliveredAt) : undefined,
          technician: techName(job),
          customerPrice: job.customerPrice ? toMinor(job.customerPrice).toString() : null,
          collected: job.deliveredAt ? "ယူပြီး" : "မယူရသေး",
          paymentStatus: job.receipt || job.paidNote ? "ရှင်းပြီး" : isUnpaid(job) ? "မရှင်းရသေး" : job.deliveredAt ? "ရှင်းရန်မရှိ" : "မယူရသေး",
          receipt: job.receipt ?? "", settled: receipt ? day(receipt.paidAt) : undefined,
          receivedAmount: receipt?.lines.find((line) => line.no === job.no)?.amount ?? null,
          notes: [job.notes, job.paidNote].filter(Boolean).join(" · "), returnOf: job.returnOf ?? "",
        };
      }),
      settlements: shopReceipts.map((receipt) => ({
        paidAt: day(receipt.paidAt), no: receipt.id, vouchers: receipt.lines.map((line) => line.no).join(", "),
        amount: receipt.amount, wallet: receipt.wallet,
      })),
    };
    setExporting(true);
    try {
      const response = await fetch("/api/v1/repairs/partners/export", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("Excel ထုတ်လို့ မရပါ။");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `partner-repairs-${todayBusinessDate()}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      push(error instanceof Error ? error.message : "Failed", "error");
    } finally {
      setExporting(false);
    }
  }

  function startEditor(kind: Editor["kind"], job?: Job) {
    setActiveJobNo(null);
    if (kind === "details" && job) {
      setEditor({ kind, draft: job.work.length ? job : { ...job, work: [{ id: newCostItemId(), name: "" }] } });
      return;
    }
    const no = "PR-" + String(1 + jobs.length).padStart(4, "0");
    const draft = newJob(no, shop, job?.model ?? "", kind === "return" ? "CHECKING" : "REQUESTED");
    setEditor({ kind, draft: {
      ...draft, owner: job?.owner ?? "", returnOf: job?.no,
      receivedAt: new Date().toISOString(),
      approvalRequired: me?.partnerShops?.approvalRequired ?? true,
    } });
  }

  function selectShop(name: string) {
    setShop(name);
    setFilter("အားလုံး");
    setQuery("");
    setSelected([]);
  }

  function savePartner() {
    if (!partnerDraft || !newPartnerName || duplicatePartner) return;
    setPartners((current) => [...current, { name: newPartnerName, contact: partnerDraft.contact.trim() }]);
    selectShop(newPartnerName);
    setPartnerDraft(null);
  }

  function patchDraft(patch: Partial<Job>) {
    setEditor((current) => current && { ...current, draft: { ...current.draft, ...patch } });
  }

  const draft = editor?.draft;
  const draftWork = draft?.work.map((line) => ({ ...line, name: line.name.trim() })).filter((line) => line.name) ?? [];
  const quoteValid = Boolean(draft && /^\d+(\.\d{1,2})?$/.test(draft.quote) &&
    (!draft.approvalRequired || toMinor(draft.quote) > 0n));
  const capturingRequest = editor?.kind === "intake" || editor?.kind === "return";
  const customerPriceValid = !draft?.customerPrice || /^\d+(\.\d{1,2})?$/.test(draft.customerPrice.trim());
  const canSave = Boolean(draft?.model.trim()) && customerPriceValid && (capturingRequest
    ? Boolean(draft?.request?.trim())
    : !costLineError(draft?.parts ?? []) && (!draft?.quote || quoteValid));
  const canSendQuote = Boolean(canSave && draft?.approvalRequired && quoteValid && draftWork.length &&
    draft.status !== "DONE" && draft.status !== "CANNOT_REPAIR");

  function saveEditor(sendQuote = false) {
    if (!editor || !canSave || (sendQuote && !canSendQuote)) return;
    const job = editor.draft;
    const old = editor.kind === "details" ? jobs.find((item) => item.no === job.no) : undefined;
    const scope = (entry: Job) => JSON.stringify([
      entry.quote ? toMinor(entry.quote).toString() : "", entry.work.map((line) => line.name),
      entry.parts.map(({ name, itemId }) => [name, itemId]),
    ]);
    const scopeChanged = Boolean(old && scope(old) !== scope({ ...job, work: draftWork }));
    const needsCheck = scopeChanged || old?.approvalRequired !== job.approvalRequired ||
      job.status === "REQUESTED" || job.status === "CHECKING";
    let status = job.status;
    if (!capturingRequest) {
      if (sendQuote) status = "WAITING";
      else if (needsCheck) status = job.approvalRequired ? "CHECKING" : job.status === "IN_PROGRESS" ? "IN_PROGRESS" : "READY_TO_START";
    }
    const saved: Job = {
      ...job, model: job.model.trim(), owner: job.owner.trim(), request: job.request?.trim(), notes: job.notes?.trim(),
      work: draftWork, status, customerPrice: job.customerPrice?.trim() || undefined,
      approval: needsCheck || sendQuote ? undefined : job.approval,
      quoteRequestedAt: sendQuote ? new Date().toISOString() : needsCheck ? undefined : job.quoteRequestedAt,
    };
    if (old) change(old, saved);
    else setJobs((current) => [{ ...saved, no: "PR-" + String(current.length + 1).padStart(4, "0") }, ...current]);
    setEditor(null);
    setFilter("အားလုံး");
  }

  function approve(job: Job, method: ApprovalMethod, contact: string, note = "", technician?: Tech) {
    if (job.status !== "WAITING") return;
    change(job, {
      status: technician ? "IN_PROGRESS" : "APPROVED",
      technician: technician ?? job.technician,
      approval: { method, contact: contact.trim(), note: note.trim(), at: new Date().toISOString() },
    });
  }

  function requestQuote(job: Job) {
    if (job.status === "CHECKING" && job.quote && job.work.length && toMinor(job.quote) > 0n) {
      change(job, { status: "WAITING", quoteRequestedAt: new Date().toISOString() });
      return;
    }
    startEditor("details", job);
  }

  async function settle() {
    if (!canSettle || !picked.length || !wallet || settlementBusy) return;
    const numbers = picked.map((job) => job.no);
    const key = JSON.stringify([workspaceUrl, wallet, shop, [...numbers].sort()]);
    if (paymentRequest.current?.key !== key) paymentRequest.current = { key, id: crypto.randomUUID() };
    setSettlementBusy(true);
    try {
      await saveWorkspace();
      const result = await api<{ workspace: PartnerWorkspace; receipt: Receipt }>(workspaceUrl, {
        method: "POST", body: { requestId: paymentRequest.current.id, revision: revision.current, walletId: wallet, shop, jobs: numbers },
      });
      applyWorkspace(result.workspace);
      paymentRequest.current = null;
      setSelected([]);
      setSettling(false);
      setReceiptOpen(result.receipt);
    } catch (error) {
      push(error instanceof Error ? error.message : "ငွေရှင်းစလစ် မသိမ်းနိုင်ပါ။", "error");
    } finally {
      setSettlementBusy(false);
    }
  }

  function assignTechnician(job: Job) {
    setActiveJobNo(null);
    setAssignment({ job, techId: job.technician?.id ?? "" });
  }

  function recordPosApproval(job: Job) {
    setActiveJobNo(null);
    setPosApproval({ job, method: "PHONE", contact: partner?.contact ?? "", note: "", techId: job.technician?.id ?? "" });
  }

  function rowActions(job: Job) {
    if (partnerView) return null;
    if (!canEdit || !canEditJobDetails(job)) return null;
    const removable = canDeleteJob(job);
    return <ActionsMenu compact label={`${job.no} လုပ်ဆောင်ချက်များ`} options={[
      { value: "edit", label: "Edit" },
      { value: "delete", label: "Delete", hidden: !removable, danger: true },
      { value: "request", label: "Request", hidden: !removable || !job.approvalRequired || job.status === "WAITING" },
      { value: "approve", label: "Approve", hidden: job.status !== "WAITING" },
    ]} onPick={(value) => {
      if (value === "edit") startEditor("details", job);
      else if (value === "delete") setDeletingJob(job);
      else if (value === "request") requestQuote(job);
      else if (value === "approve") recordPosApproval(job);
    }} />;
  }

  function primaryRepairAction(job: Job) {
    if (!canEdit) return null;
    if (job.deliveredAt) return null;
    if (["DONE", "CANNOT_REPAIR", "DECLINED"].includes(job.status)) {
      return <Button size="sm" onClick={() => {
        if (!(job.quote && toMinor(job.quote) > 0n)) { push("ကုန်ကျစရိတ် သတ်မှတ်ပြီးမှ ယူပြီး လုပ်လို့ရပါမယ်။", "error"); return; }
        change(job, { deliveredAt: new Date().toISOString() });
      }}>ယူပြီး မှတ်မည်</Button>;
    }
    if (job.status === "WAITING") {
      return <Button size="sm" onClick={() => recordPosApproval(job)}>အတည်ပြုချက် မှတ်မည်</Button>;
    }
    if (job.status === "APPROVED" || job.status === "READY_TO_START") {
      return <Button size="sm" onClick={() => assignTechnician(job)}>ပြင်ဆရာ တာဝန်ပေးမည်</Button>;
    }
    if (job.status === "IN_PROGRESS" && job.quote) {
      return <Button size="sm" onClick={() => change(job, { status: "DONE" })}>ပြင်ပြီး</Button>;
    }
    return <Button size="sm" onClick={() => startEditor("details", job)}>
      {job.status === "IN_PROGRESS" ? "ပြင်ခ ထည့်မည်" : "စစ်ဆေးချက်နှင့် ပြင်ခ ထည့်မည်"}
    </Button>;
  }

  function repairMenu(job: Job) {
    if (!canEdit || !canEditJobDetails(job)) return null;
    const item = "block min-h-9 w-full whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-xs text-gray-700 hover:bg-gray-100 focus-visible:bg-gray-100 dark:text-zinc-200 dark:hover:bg-night-800 dark:focus-visible:bg-night-800";
    return (
      <details key={job.no} className="relative shrink-0">
        <summary aria-label="လုပ်ဆောင်ချက်များ" title="လုပ်ဆောင်ချက်များ" className="flex size-9 cursor-pointer list-none items-center justify-center rounded-lg text-gray-500 dark:text-zinc-400 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-brand-600 dark:hover:bg-night-800 dark:hover:text-zinc-100 [&::-webkit-details-marker]:hidden">
          <MoreHorizontal size={16} aria-hidden="true" />
        </summary>
        <div className="absolute end-0 top-full z-10 mt-1 w-44 rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-night-750 dark:bg-night-850">
          {(job.status === "WAITING" || job.status === "APPROVED" || job.status === "READY_TO_START" || (job.status === "IN_PROGRESS" && job.quote)) &&
            <button type="button" className={item} onClick={() => startEditor("details", job)}>အသေးစိတ် ပြင်မည်</button>}
          {job.status === "IN_PROGRESS" &&
            <button type="button" className={item} onClick={() => assignTechnician(job)}>{job.technician ? "ပြင်ဆရာ ပြောင်းမည်" : "ပြင်ဆရာ တာဝန်ပေးမည်"}</button>}
          <button type="button" className={cn(item, "text-red-700 dark:text-red-300")} onClick={() => change(job, { status: "CANNOT_REPAIR" })}>ပြင်မရ</button>
        </div>
      </details>
    );
  }

  return (
    <div className="partner-shops mx-auto min-w-0 max-w-6xl space-y-1.5">
      <PageHeader title="Partner Shops">
        {canEdit && !partnerView && (filter === "အားလုံး" || filter === "ပြင်ရန်") && <Button size="sm" variant="secondary" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" onClick={() => setPartnerDraft({ name: "", contact: "" })}>Partner အသစ်</Button>}
        {canEdit && !partnerView && (filter === "အားလုံး" || filter === "ပြင်ရန်") && partner && <Button size="sm" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" onClick={() => startEditor("intake")}>ဖုန်းလက်ခံမည်</Button>}
        {canEdit && partner && !partnerView && <Button size="sm" variant="secondary" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" disabled={portalBusy} onClick={openPartnerLink}>Partner Link</Button>}
        {!partnerView && canExport && shopJobs.length > 0 && <Button size="sm" variant="secondary" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" disabled={exporting} onClick={exportRepairs}>Excel ထုတ်မည်</Button>}
        {!partnerView && filter === "ယူပြီး မရှင်းရသေး" && unpaid.length > 0 && <Button size="sm" variant="secondary" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" onClick={() => setInvoiceOpen(true)}>Invoice ထုတ်မည်</Button>}
        {!partnerView && canViewFinance && filter === "ယူပြီး မရှင်းရသေး" && <Button size="sm" variant="secondary" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" onClick={() => {
          setReportMonth(todayBusinessDate().slice(0, 7));
          setReportOpen(true);
        }}>Partner ငွေစာရင်း</Button>}
      </PageHeader>
      {workspaceError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{workspaceError} <button type="button" className="underline" onClick={() => void saveWorkspace().catch((error: Error) => setWorkspaceError(error.message))}>ပြန်သိမ်းမည်</button></p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {partner && !partnerView && <Select aria-label="Partner Shop" value={shop} onChange={(event) => selectShop(event.target.value)} className="min-h-9! max-w-36 px-2 py-0.5 text-[13px] sm:min-h-8!">{partners.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}</Select>}
        <span className="mr-auto text-xs text-gray-600 dark:text-zinc-300"><b className="text-sm text-gray-900 dark:text-zinc-100">{shop}</b>{partner?.contact && <> · {partner.contact}</>} · ပြင်ရန် {sheetTotals.inRepair} ခု · ပြင်ပြီး မယူရသေး {sheetTotals.waitingPickup} ခု · မရှင်းရသေး {sheetTotals.dueCount} ခု · <b className="tabular-nums">{display(sheetTotals.dueAmount)}</b></span>
        {canEdit && partner && <Button variant="ghost" size="sm" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" onClick={() => { setPartnerView(!partnerView); setFilter("အားလုံး"); setSelected([]); }}>{partnerView ? "POS ဘက် ကြည့်မည်" : "Partner ဘက် ကြည့်မည်"}</Button>}
      </div>
      {shopJobs.length > 0 && <div className="flex flex-wrap items-center gap-1">
        <div className="min-w-0 flex-1 basis-full sm:w-52 sm:flex-none sm:basis-auto">
          <Input type="search" aria-label="Search" placeholder="ဘောင်ချာ၊ ပိုင်ရှင်၊ မော်ဒယ် ရှာရန်" value={query} onChange={(event) => setQuery(event.target.value)} className="min-h-9! px-2.5 py-1 text-[13px] sm:min-h-8! [&::-webkit-search-cancel-button]:hidden" />
        </div>
        {query && <Button size="sm" variant="ghost" className="min-h-9 px-2 py-1 text-xs sm:min-h-8" onClick={() => setQuery("")}>ရှာထားတာ ဖျက်မည်</Button>}
        <div className="-mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">{filters.map((value) => <Button size="sm" key={value} variant={filter === value ? "primary" : "secondary"} className="min-h-9 shrink-0 whitespace-nowrap px-2 py-1 text-[12px] sm:min-h-8" onClick={() => { if (value !== filter) setFilter(value); }}>{!partnerView && value === "အတည်ပြုရန်" ? "အဖြေစောင့်" : value}</Button>)}</div>
      </div>}
      {visible.length > 0 && <div className="space-y-2 sm:hidden">
        {canSelect && pageDue.length > 0 && <label className="flex min-h-9 cursor-pointer items-center gap-2 px-1 text-xs font-medium">
          <span className="flex min-h-9 min-w-9 items-center justify-center">
            <input type="checkbox" className="size-5 cursor-pointer accent-brand-600" aria-label="ဒီစာမျက်နှာက မရှင်းရသေးအားလုံး ရွေးမည်"
              ref={(el) => { if (el) el.indeterminate = somePageDueSelected; }}
              checked={allPageDueSelected} onChange={(event) => togglePageDue(event.target.checked)} />
          </span>
          အားလုံး ရွေးမည်
          <span className="text-gray-500 dark:text-zinc-400">မရှင်းရသေး {pageDue.length} ခု</span>
        </label>}
        {paged.map((job) => (
          <div key={job.no} className={cn("flex gap-1 rounded-xl border bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:bg-night-850 dark:shadow-none", selected.includes(job.no) ? "border-brand-400 dark:border-brand-600" : "border-gray-200/80 dark:border-night-750")}>
            {canSelect && <div className="shrink-0 pt-0.5">{selectionCheckbox(job)}</div>}
            <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <button type="button" className="min-h-9 min-w-0 text-left" onClick={() => setActiveJobNo(job.no)}>
                <span className="block truncate text-sm font-semibold text-brand-700 dark:text-brand-300">{job.no}</span>
                <span className="block truncate text-sm font-medium">{job.owner || "—"} · {job.model}</span>
                <span className="block truncate text-xs text-gray-500 dark:text-zinc-400">{fmtDate(job.receivedAt)}{(showsQuote(job, partnerView) && job.work.length > 0 ? job.work.map((line) => line.name).join(" · ") : job.request) ? ` · ${showsQuote(job, partnerView) && job.work.length > 0 ? job.work.map((line) => line.name).join(" · ") : job.request}` : ""}</span>
                {job.returnOf && <span className="block text-xs text-gray-500 dark:text-zinc-400">Return · {job.returnOf}</span>}
              </button>
              {showRowActions && rowActions(job)}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {statusControl(job)}
              {collectedControl(job)}
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 text-sm">
              <span className="tabular-nums">{costControl(job)}</span>
              <span className="text-xs">{paymentControl(job)}</span>
            </div>
            </div>
          </div>
        ))}
      </div>}
      {visible.length > 0 && <div className="hidden sm:block">
        <div className="max-w-full overscroll-x-contain overflow-x-auto rounded-xl border border-gray-200/80 shadow-[0_1px_2px_rgba(16,24,40,0.04)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:border-night-750 dark:shadow-none">
        <table className={cn("grid-table w-full whitespace-nowrap text-xs", showRowActions && "has-actions")}>
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-750 dark:bg-night-800/60 dark:text-zinc-400">
              {canSelect && <th scope="col" className="w-10 px-1 py-1">
                <label className="flex min-h-9 min-w-9 cursor-pointer items-center justify-center" title="ဒီစာမျက်နှာက မရှင်းရသေးအားလုံး ရွေးမည်">
                  <input type="checkbox" className="size-5 cursor-pointer accent-brand-600 disabled:cursor-not-allowed disabled:opacity-40" aria-label="ဒီစာမျက်နှာက မရှင်းရသေးအားလုံး ရွေးမည်"
                    ref={(el) => { if (el) el.indeterminate = somePageDueSelected; }}
                    disabled={pageDue.length === 0}
                    checked={allPageDueSelected} onChange={(event) => togglePageDue(event.target.checked)} />
                </label>
              </th>}
              {["ရက်စွဲ", "Voucher", "ပိုင်ရှင်နာမည်", "Phone Model", "ပြင်ဆင်မှုအပိုင်း", "အခြေအနေ",
                "ကုန်ကျစရိတ်", "ယူပြီး အခြေအနေ", "ငွေရှင်း အခြေအနေ",
                ...(showRowActions ? [""] : [])].map((header, index) => (
                <th key={header + index} scope="col" className={cn("px-1.5 py-1 text-[10px] font-semibold leading-tight", header === "ကုန်ကျစရိတ်" && "text-right")}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 bg-white dark:divide-night-750 dark:bg-night-850">
        {paged.map((job) => {
          return (
          <tr key={job.no} className={selected.includes(job.no) ? "bg-brand-50/70 dark:bg-brand-500/10" : undefined}>
            {canSelect && <td className="w-10 px-1 py-1 align-middle">{selectionCheckbox(job)}</td>}
            <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{fmtDate(job.receivedAt)}</td>
            <td className="whitespace-nowrap px-1 py-1.5 text-xs font-medium">
              <div className="flex items-center gap-1.5">
                <button type="button" className="whitespace-nowrap text-brand-700 hover:underline dark:text-brand-300" onClick={() => setActiveJobNo(job.no)}>{job.no}</button>
              </div>
              {job.returnOf && <div className="text-xs text-gray-500 dark:text-zinc-400">Return · {job.returnOf}</div>}
            </td>
            <td className="px-2 py-1.5 font-semibold" title={job.owner || undefined}>{job.owner || "—"}</td>
            <td className="px-2 py-1.5">{job.model}</td>
            <td className="px-2 py-1.5">
              {showsQuote(job, partnerView) && job.work.length > 0
                ? <ul className="space-y-0.5">{job.work.map((line) => <li key={line.id}>{line.name}</li>)}</ul>
                : job.request || job.partnerComments?.[0]?.text}
              {!partnerView && job.parts.length > 0 && <span className="text-xs text-gray-500 dark:text-zinc-400">ထည့်သုံးပစ္စည်း {job.parts.length} လိုင်း</span>}
            </td>
            <td className="whitespace-nowrap px-1 py-1.5">{statusControl(job)}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{costControl(job)}</td>
            <td className="whitespace-nowrap px-2 py-1.5">{collectedControl(job)}</td>
            <td className="px-2 py-1.5">{paymentControl(job)}</td>
            {showRowActions && <td className="w-10 px-1 py-1 text-center">{rowActions(job)}</td>}
          </tr>
          );
        })}
          </tbody>
        </table>
        </div>
      </div>}
      {visible.length > pageSize && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-zinc-300">
        <span>{(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, visible.length)} / {visible.length} ခု</span>
        <span className="flex items-center gap-1.5">
          <Button size="sm" variant="secondary" className="min-h-9 sm:min-h-8" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>အရင်စာမျက်နှာ</Button>
          <span className="tabular-nums">စာမျက်နှာ {safePage} / {pageCount}</span>
          <Button size="sm" variant="secondary" className="min-h-9 sm:min-h-8" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>နောက်စာမျက်နှာ</Button>
        </span>
      </div>}
      {visible.length === 0 && <Card><Empty message={searching ? "ရှာထားတဲ့ စာသားနဲ့ ကိုက်ညီတဲ့စာရင်း မတွေ့ပါ။" : "စာရင်းမရှိသေးပါ။"} /></Card>}
      {filter === "ရှင်းပြီး" && receipts.filter((receipt) => receipt.shop === shop && (!searching || visible.some((job) => job.receipt === receipt.id))).map((receipt) => (
        <Card key={receipt.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <b>{receipt.id} · {display(BigInt(receipt.amount))}</b>
            <p>{fmtDateTime(receipt.paidAt)} · {receipt.lines.map((line) => line.no).join(" · ")}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setReceiptOpen(receipt)}>Invoice ကြည့်မည်</Button>
        </Card>
      ))}

      {picked.length > 0 && <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-brand-200 bg-brand-50 px-2.5 py-1.5 shadow-lg dark:border-brand-500/30 dark:bg-brand-500/10 lg:bottom-4">
        <div className="min-w-0 text-xs text-brand-950 dark:text-brand-300">
          <b className="text-sm">ရွေးထား {picked.length} ခု</b>
          <span className="ml-2">စုစုပေါင်း <b className="tabular-nums">{display(total(picked))}</b></span>
          {hiddenPicked > 0 && <p>လက်ရှိ filter အပြင်ဘက်မှာ ရွေးထားတာ {hiddenPicked} ခု ပါပါတယ်။</p>}
        </div>
        <span className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="secondary" className="min-h-9 px-2.5 py-1 text-xs" onClick={() => setSelected([])}>ဖျက်မည်</Button>
          {canSettle && <Button size="sm" className="min-h-9 px-3 py-1 text-xs" onClick={() => setSettling(true)}>ရှင်းမည်</Button>}
        </span>
      </div>}

      <Modal open={!!partnerDraft} onClose={() => setPartnerDraft(null)} title="Partner အသစ်ထည့်မည်"
        footer={<Button disabled={!newPartnerName || duplicatePartner} onClick={savePartner}>Partner သိမ်းမည်</Button>}>
        {partnerDraft && <div className="space-y-2">
          <Input label="Partner ဆိုင်နာမည်" value={partnerDraft.name} onChange={(event) => setPartnerDraft({ ...partnerDraft, name: event.target.value })} />
          <Input label="ဆိုင်တာဝန်ခံ နာမည်" value={partnerDraft.contact} onChange={(event) => setPartnerDraft({ ...partnerDraft, contact: event.target.value })} />
          {duplicatePartner && <p className="text-xs text-red-600 dark:text-red-400">ဒီဆိုင်နာမည် ရှိပြီးသားပါ။</p>}
        </div>}
      </Modal>
      <Modal open={portalOpen} onClose={() => setPortalOpen(false)} title={shop + " · Partner Link"}
        footer={<>
          <Button variant="secondary" disabled={portalBusy} onClick={revokePartnerLink}>Link ပိတ်မည်</Button>
          <Button disabled={portalBusy} onClick={() => void navigator.clipboard.writeText(portalUrl).then(
            () => push("Link ကူးပြီးပါပြီ"), () => push("Link ကို ရွေးပြီး ကူးယူပါ။", "error"),
          )}>Link ကူးမည်</Button>
        </>}>
        <Input label="Partner Link" value={portalUrl} readOnly onFocus={(event) => event.target.select()} />
      </Modal>
      <Modal open={!!deletingJob} onClose={() => setDeletingJob(null)} title="အလုပ်စာရင်း ဖျက်မည်"
        footer={<>
          <Button variant="secondary" onClick={() => setDeletingJob(null)}>Cancel</Button>
          <Button variant="danger" onClick={() => {
            const job = shopJobs.find((entry) => entry.no === deletingJob?.no);
            if (canEdit && job && canDeleteJob(job)) change(job, { deletedAt: new Date().toISOString() });
            setDeletingJob(null);
          }}>ဖျက်မည်</Button>
        </>}>
        {deletingJob && <p className="text-sm">{deletingJob.no} · {deletingJob.model}</p>}
      </Modal>

      <Modal open={!!activeJob} onClose={() => setActiveJobNo(null)} title={activeJob?.no ?? ""} compact
        footer={activeJob && !partnerView ? primaryRepairAction(activeJob) : undefined}>
        {activeJob && <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><strong>{activeJob.owner || "—"}</strong><div className="text-sm text-gray-600 dark:text-zinc-300">{activeJob.model} · {shop}</div></div>
            {!partnerView && repairMenu(activeJob)}
          </div>
          {activeJob.request && <p className="text-sm">{activeJob.request}</p>}
          {showsQuote(activeJob, partnerView) && <div className="space-y-1 text-sm">
            <ul>{activeJob.work.map((line) => <li key={line.id}>{line.name}</li>)}</ul>
            {activeJob.quote && <b>{display(toMinor(activeJob.quote))}</b>}
          </div>}
          <p><span className={statusClass(activeJob.status)}>{statusLabel(activeJob, partnerView)}</span></p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs [&_dt]:text-gray-500 dark:[&_dt]:text-zinc-400 [&_dd]:min-w-0 [&_dd]:tabular-nums [&_dd]:[overflow-wrap:anywhere]">
            <dt>လာအပ်ရက်</dt><dd>{fmtDateTime(activeJob.receivedAt)}</dd>
            <dt>လာယူချိန်</dt><dd>{activeJob.deliveredAt ? fmtDateTime(activeJob.deliveredAt) : "မယူရသေး"}</dd>
            <dt>ယူပြီး အခြေအနေ</dt><dd>{activeJob.deliveredAt ? "ယူပြီး" : "မယူရသေး"}</dd>
            {!partnerView && <><dt>Customer ဈေး</dt><dd>{activeJob.customerPrice ? display(toMinor(activeJob.customerPrice)) : "—"}</dd></>}
            {!partnerView && <><dt>ဆရာအမည်</dt><dd>{techName(activeJob) || "—"}</dd></>}
            <dt>ငွေရှင်း အခြေအနေ</dt><dd>{partnerJobPayment(activeJob) === "paid" ? "ရှင်းပြီး" : partnerJobPayment(activeJob) === "due" ? `မရှင်းရသေး · ${display(toMinor(activeJob.quote))}` : activeJob.deliveredAt ? "ရှင်းရန်မရှိ" : "—"}</dd>
            {activeJob.paidNote && <><dt>ငွေရှင်း မှတ်ချက်</dt><dd>{activeJob.paidNote}</dd></>}
            {activeJob.quoteRequestedAt && <><dt>အတည်ပြုချက် တောင်းချိန်</dt><dd>{fmtDateTime(activeJob.quoteRequestedAt)}</dd></>}
          </dl>
          {activeJob.receipt && <Button size="sm" variant="secondary" onClick={() => {
            const receipt = receipts.find(({ id }) => id === activeJob.receipt);
            if (!receipt) return;
            setActiveJobNo(null);
            setReceiptOpen(receipt);
          }}>Invoice ကြည့်မည်</Button>}
          {!partnerView && activeJob.approval && <div className="text-xs text-gray-600 dark:text-zinc-300">
            <p>{approvalLabels[activeJob.approval.method]} · {activeJob.approval.contact} · {fmtDateTime(activeJob.approval.at)}</p>
            {activeJob.approval.note && <p>{activeJob.approval.note}</p>}
          </div>}
          {!partnerView && techName(activeJob) && <p className="text-xs text-gray-600 dark:text-zinc-300">Service Tech · {techName(activeJob)}</p>}
          {!partnerView && activeJob.notes && <p className="whitespace-pre-wrap text-xs text-gray-600 dark:text-zinc-300">{activeJob.notes}</p>}
          {!!activeJob.partnerComments?.length && <section className="space-y-1 border-t border-gray-200 pt-2 dark:border-night-750">
            <h3 className="text-xs font-semibold">Partner မှတ်ချက်များ</h3>
            <ul className="space-y-2 text-sm">
              {activeJob.partnerComments.map((comment) => <li key={comment.id}>
                <p className="whitespace-pre-wrap break-words">{comment.text}</p>
                <p className="text-xs text-gray-500 dark:text-zinc-400">{fmtDateTime(comment.at)}</p>
              </li>)}
            </ul>
          </section>}
          {!partnerView && !activeJob.approvalRequired && <p className="text-xs text-gray-600 dark:text-zinc-300">Partner အတည်ပြုချက် မလို</p>}
          {!partnerView && activeJob.status === "IN_PROGRESS" && !activeJob.quote && <p className="text-xs text-amber-700 dark:text-amber-300">ပြင်ပြီးအဖြစ် မှတ်ရန် ပြင်ခအရင်ထည့်ပါ။</p>}
        </div>}
      </Modal>

      <Modal open={!!editor} onClose={() => setEditor(null)} title={editor?.kind === "return" ? "Return လက်ခံမည်" : editor?.kind === "details" ? "စစ်ဆေးချက်နှင့် ပြင်ခ" : partnerView ? "ပြင်ရန် အပ်မည်" : "ဖုန်းလက်ခံမည်"} compact
        footer={<>
          {capturingRequest && <Button size="sm" variant="secondary" onClick={() => setEditor(null)}>Cancel</Button>}
          <Button size="sm" variant={draft?.approvalRequired && !capturingRequest ? "secondary" : "primary"} disabled={!canSave} onClick={() => saveEditor()}>
            {!capturingRequest && draft?.approvalRequired ? "မူကြမ်းသိမ်းမည်" : "သိမ်းမည်"}
          </Button>
          {!capturingRequest && draft?.approvalRequired && <Button size="sm" disabled={!canSendQuote} onClick={() => saveEditor(true)}>အတည်ပြုချက် တောင်းမည်</Button>}
        </>}>
        {draft && <div className="space-y-3">
          {draft.returnOf && <p className="text-xs text-gray-600 dark:text-zinc-300">မူလဘောင်ချာ {draft.returnOf}</p>}
          {capturingRequest ? <>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input label="Phone Model" value={draft.model} onChange={(event) => patchDraft({ model: event.target.value })} />
              <Input label="ဖုန်းပိုင်ရှင်" value={draft.owner} onChange={(event) => patchDraft({ owner: event.target.value })} />
            </div>
            <Input label="တွေ့ရတဲ့ ချို့ယွင်းချက်" value={draft.request ?? ""} onChange={(event) => patchDraft({ request: event.target.value })} />
            <Input label="Customer ဈေး" value={draft.customerPrice ?? ""} inputMode="decimal" onChange={(event) => patchDraft({ customerPrice: event.target.value })} />
          </> : <>
          <div>
            <p className="text-sm font-semibold">{draft.model}{draft.owner && <span className="font-normal text-gray-600 dark:text-zinc-300"> · {draft.owner}</span>}</p>
            {draft.request && <p className="mt-0.5 text-xs text-gray-600 dark:text-zinc-300">{draft.request}</p>}
          </div>
          {!!draft.partnerComments?.length && <div className="space-y-1 rounded-lg bg-gray-50 p-2.5 text-xs dark:bg-night-800">
            <b>Partner မှတ်ချက်များ</b>
            {draft.partnerComments.map((comment) => <p key={comment.id} className="whitespace-pre-wrap break-words">{comment.text}</p>)}
          </div>}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <b className="text-sm">ပြင်ဆင်မှုအပိုင်း</b>
              <Button size="sm" variant="ghost" onClick={() => patchDraft({ work: [...draft.work, { id: newCostItemId(), name: "" }] })}>
                <Plus size={14} className="mr-1 inline" />ထပ်ထည့်မည်
              </Button>
            </div>
            {draft.work.map((line, index) => <div className="flex items-center gap-1.5" key={line.id}>
              <input aria-label={`ပြင်ဆင်မှု ${index + 1}`} className="h-9 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400" value={line.name} onChange={(event) => patchDraft({ work: draft.work.map((other) => other.id === line.id ? { ...other, name: event.target.value } : other) })} />
              {draft.work.length > 1 && <Button size="sm" variant="ghost" className="min-h-9 min-w-9 shrink-0 px-0" aria-label={`ပြင်ဆင်မှု ${index + 1} ဖယ်မည်`} onClick={() => patchDraft({ work: draft.work.filter((other) => other.id !== line.id) })}><X size={15} /></Button>}
            </div>)}
          </section>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input label="ကုန်ကျစရိတ် (Partner ပေးရမည့်ဈေး)" value={draft.quote} inputMode="decimal" onChange={(event) => patchDraft({ quote: event.target.value })} />
            <Input label="Customer ဈေး" value={draft.customerPrice ?? ""} inputMode="decimal" onChange={(event) => patchDraft({ customerPrice: event.target.value })} />
          </div>
          <details key={draft.no} className="group rounded-lg border border-gray-200 dark:border-night-750">
            <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-medium text-gray-700 dark:text-zinc-300 [&::-webkit-details-marker]:hidden">
              <span>အပိုပစ္စည်းနှင့် အခြားအချက်များ{draft.parts.length > 0 ? ` · ${display(linesTotalMinor(draft.parts))}` : ""}</span>
              <ChevronDown size={15} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t border-gray-200 p-2.5 dark:border-night-750">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input label="Phone Model" value={draft.model} onChange={(event) => patchDraft({ model: event.target.value })} />
                <Input label="ဖုန်းပိုင်ရှင်" value={draft.owner} onChange={(event) => patchDraft({ owner: event.target.value })} />
              </div>
              <RepairPartPicker branchId={defaultBranchId} picked={Object.fromEntries(pickedParts(draft.parts).map(({ itemId, quantity }) => [itemId, quantity]))}
                onPick={(part) => patchDraft({ parts: [...draft.parts, { id: newCostItemId(), name: part.name, itemId: part.id, amount: minorToInput(part.costPrice), pending: true }] })} />
              <RepairCostLines lines={draft.parts} onChange={(parts) => patchDraft({ parts })} />
              <Input label="ဆိုင်တွင်း မှတ်ချက်" value={draft.notes ?? ""} onChange={(event) => patchDraft({ notes: event.target.value })} />
              <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="size-5 shrink-0 cursor-pointer accent-brand-600" checked={draft.approvalRequired} onChange={(event) => patchDraft({ approvalRequired: event.target.checked })} />
                Partner အတည်ပြုချက် လိုသည်
              </label>
            </div>
          </details>
          </>}
        </div>}
      </Modal>
      <Modal open={reportOpen} onClose={() => setReportOpen(false)} title="Partner ငွေစာရင်း">
        <div className="space-y-3">
          <p className="text-xs text-gray-500 dark:text-zinc-400">{shop}</p>
          <Input label="လ" type="month" value={reportMonth} onChange={(event) => setReportMonth(event.target.value)} />
          {report && <>
            <dl className="grid grid-cols-2 gap-2 text-sm [&_dd]:text-right [&_dd]:tabular-nums">
              <dt>လအစ ရရန်ကျန်</dt><dd>{display(report.opening)}</dd>
              <dt>ဒီလ ကျသင့်ငွေ</dt><dd>{display(report.billed)}</dd>
              <dt>ဒီလ လက်ခံငွေ</dt><dd>{display(report.received)}</dd>
              <dt className="font-semibold">လကုန် ရရန်ကျန်</dt><dd className="font-semibold">{display(report.closing)}</dd>
            </dl>
            {report.byWallet.size > 0 && <dl className="grid grid-cols-2 gap-2 border-t border-gray-200 pt-2 text-sm dark:border-night-750 [&_dd]:text-right [&_dd]:tabular-nums">
              {[...report.byWallet].map(([walletName, amount]) => <div key={walletName} className="contents"><dt>{walletName}</dt><dd>{display(amount)}</dd></div>)}
            </dl>}
          </>}
        </div>
      </Modal>
      <Modal open={!!posApproval} onClose={() => setPosApproval(null)} title="ရရှိထားသော အတည်ပြုချက်"
        footer={<Button disabled={!posApproval?.contact.trim() || (posApproval.method === "OTHER" && !posApproval.note.trim())} onClick={() => {
          if (!posApproval) return;
          const technician = technicians?.find((tech) => tech.id === posApproval.techId);
          approve(posApproval.job, posApproval.method, posApproval.contact, posApproval.note, technician);
          setActiveJobNo(posApproval.job.no);
          setPosApproval(null);
        }}>{posApproval?.techId ? "အတည်ပြုပြီး တာဝန်ပေးမည်" : "အတည်ပြုပြီး မှတ်မည်"}</Button>}>
        {posApproval && <div className="space-y-2">
          <p className="text-sm">{posApproval.job.model} · {display(toMinor(posApproval.job.quote))}</p>
          <Select label="အတည်ပြုခဲ့သည့် နည်းလမ်း" value={posApproval.method} onChange={(event) => setPosApproval({ ...posApproval, method: event.target.value as typeof posApproval.method })}>
            <option value="PHONE">{approvalLabels.PHONE}</option>
            <option value="MESSAGE">{approvalLabels.MESSAGE}</option>
            <option value="OTHER">{approvalLabels.OTHER}</option>
          </Select>
          <Input label="အတည်ပြုပေးသူ" value={posApproval.contact} onChange={(event) => setPosApproval({ ...posApproval, contact: event.target.value })} />
          <Input label="မှတ်ချက်" value={posApproval.note} onChange={(event) => setPosApproval({ ...posApproval, note: event.target.value })} />
          {Boolean(technicians?.length) && <Select label="Service Tech" value={posApproval.techId} onChange={(event) => setPosApproval({ ...posApproval, techId: event.target.value })}>
            <option value="">နောက်မှ တာဝန်ပေးမည်</option>
            {technicians?.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
          </Select>}
        </div>}
      </Modal>
      <Modal open={!!assignment} onClose={() => setAssignment(null)} title="Service Tech တာဝန်ပေးမည်"
        footer={assignment && technicians?.length ? <>
          <Button variant="secondary" onClick={() => setAssignment(null)}>Cancel</Button>
          <Button disabled={!assignment.techId} onClick={() => {
            const technician = technicians.find((tech) => tech.id === assignment.techId);
            if (!technician) return;
            change(assignment.job, { technician, status: "IN_PROGRESS" });
            setActiveJobNo(assignment.job.no);
            setAssignment(null);
          }}>တာဝန်ပေးမည်</Button>
        </> : undefined}>
        {assignment && (technicians?.length ? (
          <Select label="Service Tech" value={assignment.techId} onChange={(event) => setAssignment({ ...assignment, techId: event.target.value })}>
            <option value="">ရွေးပါ</option>
            {technicians.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
          </Select>
        ) : <p className="text-sm text-gray-600 dark:text-zinc-300">{technicians ? "Service Tech အကောင့် မရှိသေးပါ။" : "Service Tech စာရင်း မရနိုင်သေးပါ။"}</p>)}
      </Modal>
      <Modal open={settling} onClose={() => { if (!settlementBusy) setSettling(false); }} title={shop + " · ငွေလက်ခံမည်"} footer={<Button disabled={settlementBusy || !picked.length || !wallet} onClick={settle}>ငွေလက်ခံမည်</Button>}>
        <div className="space-y-2">
          {picked.map((job) => <div key={job.no} className="flex items-center justify-between gap-2 border-b border-gray-200 pb-1.5 text-sm dark:border-night-750">
            <div><b>{job.owner || "—"}</b><div className="text-xs text-gray-500 dark:text-zinc-400">{job.no} · {job.model}</div></div>
            <b className="whitespace-nowrap tabular-nums">{display(toMinor(job.quote))}</b>
          </div>)}
          <Select label="Wallet" value={wallet} disabled={settlementBusy} onChange={(event) => setWallet(event.target.value)}>
            {!wallets.length && <option value="">အသုံးပြုနိုင်သော Wallet မရှိပါ</option>}
            {wallets.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
          </Select>
          <p className="text-sm">ရွေးထားသော စုစုပေါင်း <b className="tabular-nums">{display(total(picked))}</b></p>
        </div>
      </Modal>
      {invoiceOpen && <PartnerInvoiceModal onClose={() => setInvoiceOpen(false)} invoice={{
        invoiceNo: unpaidPartnerInvoiceNo(shop),
        issuedAt: new Date().toISOString(),
        partner: shop,
        status: "unpaid",
        currency,
        lines: (picked.length ? picked : unpaid).map((job) => ({
          no: job.no, receivedAt: job.receivedAt, deliveredAt: job.deliveredAt,
          owner: job.owner || undefined, model: job.model,
          repair: job.work.map((line) => line.name).join(", ") || undefined,
          amount: toMinor(job.quote).toString(),
        })),
        shop: me?.business ?? { name: "Mahar Shwe Mobile" },
      }} />}
      {receiptOpen && <PartnerSettlementSlip receipt={portalReceiptWithDetails(receiptOpen, sharedRowsByVoucher)}
        partner={receiptOpen.shop} currency={currency} shop={me?.business ?? undefined} onClose={() => setReceiptOpen(null)} />}
    </div>
  );
}
