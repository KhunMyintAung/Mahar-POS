"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { autoCorrectDevice } from "@/lib/autoCorrect";
import { Banknote, Check, CheckCircle2, ChevronDown, Clock3, Hourglass, PackageCheck, Phone, Plus, Printer, Search, Wrench, Ban, X } from "lucide-react";
import { api } from "@/lib/client";
import { fmtMoney } from "@/lib/format";
import { shopZone } from "@/lib/dates";
import { Button, Card, Empty, Input, Modal, Select, Spinner, Table, cn, useToast } from "@/components/ui";
import { RepairPartPicker } from "@/components/RepairPartPicker";
import { RepairCostLines } from "@/components/RepairCostLines";
import { RepairDailyProfit } from "@/components/RepairDailyProfit";
import { costItemsPayload, costLineError, linesFromJob, linesTotalMinor, newCostItemId, minorToInput, normalizeCostItems, pickedParts, type CostDraft } from "@/lib/repairCostItems";
import { parseRepairFlow, REPAIR_FLOW_KEY, type RepairParts } from "@/lib/repairFlow";
import { Paginated } from "@/components/Pager";
import { useAuth, useCurrency } from "@/components/AppShell";
import { useNewModal } from "@/lib/useNewModal";
import { RepairVoucher, RepairVoucherSlip, type RepairVoucherData } from "@/components/RepairVoucher";
import { openPrintWindow, printRepairVoucher } from "@/lib/slipPrint";
import { intakePrintPlan, repairAutoPrint } from "@/lib/repairPrint";
import type { RepairVoucherSettings } from "@/lib/repairVoucherSettings";
import { currencyLanguage, type AppLanguage } from "@/lib/currency";
import { splitBrandModel } from "@/lib/deviceName";
import { PRIORITIES, REPAIR_STATUSES, REPAIR_STATUS_LABELS, nextStatuses, type RepairStatus } from "@/lib/repairStatus";
import { PageHeader } from "@/components/PageHeader";
import { RepairTabs } from "@/components/RepairTabs";
import { RepairSyncBar } from "@/components/NetModeBar";
import { BrandChip } from "@/components/BrandChip";
import Link from "next/link";
import { isNetworkError } from "@/lib/netMode";
import {
  discardLocalRepair, filterJobs, isLocalJob, keepsRepairs, overlay, repairAction, summarize, monthOf, topUpNumbers, useRepairOps,
  type RepairOpKind,
} from "@/lib/offlineRepairs";

/** Who repairs it: picked from the users with the Service Tech role. With none yet, a link to
 *  add one (for whoever can manage users). A name kept from before that is no longer a Service
 *  Tech stays as an option, so editing the job does not drop it. */
function TechnicianPicker({ techs, value, onChange, canAddUser }: {
  techs: { id: string; name: string }[] | null; value: string; onChange: (name: string) => void; canAddUser: boolean;
}) {
  if (techs && techs.length === 0 && !value) {
    return (
      <div>
        <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Technician</span>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-500 dark:border-gray-700">
          <span>No Service Tech user yet.</span>
          {canAddUser ? (
            <Link href="/users?new=1&role=Service%20Tech" className="font-medium text-blue-600 hover:underline">+ Add a Service Tech</Link>
          ) : (
            <span>Ask the owner to add one.</span>
          )}
        </div>
      </div>
    );
  }
  const names = (techs ?? []).map((t) => t.name);
  return (
    <Select label="Technician" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Not given yet</option>
      {value && !names.includes(value) && <option value={value}>{value}</option>}
      {names.map((n) => <option key={n} value={n}>{n}</option>)}
    </Select>
  );
}

/** A job given to a technician is being worked on: one only taken in or being checked moves
 *  to In Progress (through the normal status change, so it is logged and Telegram hears). */
const STARTS_WORK = ["RECEIVED", "CHECKING"];

interface Job {
  id: string; jobNo: string; status: string; priority: string;
  customerName?: string; customerPhone?: string;
  deviceBrand: string; deviceModel: string; imei?: string;
  accessories?: string; problem: string; intakeCondition?: string; notes?: string;
  estimatedCost: string; partsCost: string; finalCost: string;
  /** Lines the cost is made of, when the job has them. */
  costItems?: unknown;
  depositAmount: string; paidAmount: string;
  receivedAt: string; deliveredAt?: string; promisedAt?: string | null;
  /** Could not be repaired; still true once the device has been handed back. */
  cannotRepair?: boolean;
  trackToken?: string | null; receivedByName?: string;
  /** Who repairs it, by name. */
  technicianName?: string | null;
  branchId?: string;
  /** A trade-in phone the shop owns: repaired for stock, closed from Purchases → Trade-in. */
  serialId?: string | null;
  /** Kept on this device without the internet, not on the server yet. */
  offline?: "pending" | "failed";
  offlineError?: string;
}
interface Wallet { id: string; name: string; currency: string; currentBalance: string; logoUrl?: string | null; color?: string | null }
interface Summary { total: number; inWorkflow: number; completed: number; cannotRepair?: number; delivered: number; cancelled?: number; unpaid?: number; month: string }
interface Suggestions { brands: string[]; pairs: { brand: string; model: string }[] }

const STATUS_TONE: Record<string, string> = {
  RECEIVED: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  CHECKING: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300",
  IN_PROGRESS: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  WAITING_PARTS: "bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300",
  DONE: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  CANNOT_REPAIR: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  DELIVERED: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  CANCELLED: "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400",
};

/** A charge is set and all of it has been taken. */
const settled = (job: Pick<Job, "finalCost" | "paidAmount">) =>
  Number(job.finalCost) > 0 && Number(job.paidAmount) >= Number(job.finalCost);

/** 11/12/2026, the shop's own day. */
function listDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { timeZone: shopZone(), day: "2-digit", month: "2-digit", year: "numeric" });
}

/** The charge when one is set, otherwise the estimate. Blank when neither is. */
function listAmount(job: Pick<Job, "finalCost" | "estimatedCost">): string {
  const minor = Number(job.finalCost) || Number(job.estimatedCost) || 0;
  return minor > 0 ? fmtMoney(String(minor)) : "";
}

/** The list's first pill. The job still has its real status; this is only how the row looks.
 *  Work still on the bench is "To repair", finished work is "Completed" or "Cannot repair". */
function progressFace(job: Pick<Job, "status" | "cannotRepair">): { label: string; tone: string; icon: "wait" | "ok" | "no" } {
  const failed = job.status === "CANNOT_REPAIR" || (job.status === "DELIVERED" && job.cannotRepair);
  if (job.status === "CANCELLED") return { label: "Cancelled", tone: "bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-200", icon: "no" };
  if (failed) return { label: "Cannot repair", tone: "bg-gray-400 text-white", icon: "no" };
  if (job.status === "DONE" || job.status === "DELIVERED") return { label: "Completed", tone: "bg-green-600 text-white", icon: "ok" };
  return { label: "To repair", tone: "bg-orange-200 text-orange-900 dark:bg-orange-900/50 dark:text-orange-50", icon: "wait" };
}

function faceIcon(kind: "wait" | "ok" | "no") {
  if (kind === "ok") return <Check size={12} strokeWidth={3} />;
  if (kind === "no") return <X size={12} strokeWidth={3} />;
  return <Hourglass size={11} />;
}

/** The problem, edited in the cell. Empty is not saved: a job has to say what is wrong. */
function ProblemCell({ problem, canEdit, onSave }: { problem: string; canEdit: boolean; onSave: (next: string) => void }) {
  const [value, setValue] = useState(problem);
  if (!canEdit) return <span className="block max-w-[8rem] truncate" title={problem}>{problem}</span>;
  return (
    <input
      value={value}
      aria-label="Problem"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        const next = value.trim();
        if (!next || next === problem) { setValue(problem); return; }
        onSave(next);
      }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur(); }}
      className="w-full min-w-[3.5rem] max-w-[8rem] rounded border border-transparent bg-transparent px-1 py-0 text-xs outline-none focus:border-blue-500 focus:bg-white dark:focus:bg-gray-900"
    />
  );
}

/** The status pill, which opens a small list of the moves allowed from here.
 *
 *  Not a native select: browsers draw their own arrow and text on one, which came out large
 *  and doubled on some phones. The list is fixed-positioned so the table's sideways scroll
 *  does not clip it. */
function StatusMenu({ status, options, disabled, onPick, label, tone, icon }: {
  status: string; options: RepairStatus[]; disabled?: boolean; onPick: (s: RepairStatus) => void;
  /** The closed pill. The menu still lists the real statuses the job can move to. */
  label?: string; tone?: string; icon?: ReactNode;
}) {
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    // The table or page scrolling detaches the fixed menu from its pill, so close it then;
    // scrolling inside the menu itself (a long list) must not.
    const close = (e?: Event) => { if (e && menuRef.current?.contains(e.target as Node)) return; setAt(null); };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [at]);

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const left = Math.max(8, Math.min(r.left, window.innerWidth - 176 - 8));
          // Near the bottom of the screen the list opens upward, so its lower items stay on
          // screen instead of running off below, where a scroll would only close it.
          const height = options.length * 34 + 8;
          setAt(r.bottom + 4 + height > window.innerHeight - 8
            ? { left, bottom: window.innerHeight - r.top + 4 }
            : { left, top: r.bottom + 4 });
        }}
        title={REPAIR_STATUS_LABELS[status as RepairStatus] ?? status}
        className={cn(
          "inline-flex items-center gap-1 whitespace-nowrap rounded-full py-0.5 pl-2 pr-1 text-[11px] font-semibold disabled:opacity-60",
          tone ?? STATUS_TONE[status] ?? STATUS_TONE.CANCELLED,
        )}
      >
        {icon}
        {label ?? REPAIR_STATUS_LABELS[status as RepairStatus] ?? status}
        <ChevronDown size={11} className="opacity-70" />
      </button>
      {at && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAt(null)} />
          <div
            ref={menuRef}
            role="menu"
            className="fixed z-50 w-44 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-900"
            style={{ top: at.top, bottom: at.bottom, left: at.left, maxHeight: "calc(100dvh - 16px)" }}
          >
            {options.map((s) => (
              <button
                key={s}
                type="button"
                role="menuitem"
                onClick={() => { setAt(null); onPick(s); }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                <span className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_TONE[s]?.split(" ")[0])} />
                {REPAIR_STATUS_LABELS[s]}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

const blankForm = {
  customerName: "", customerPhone: "",
  deviceBrand: "", deviceModel: "", imei: "",
  accessories: "", problem: "", intakeCondition: "", priority: "NORMAL",
  estimatedCost: "", depositAmount: "", depositWalletId: "",
  promisedAt: "", notes: "", technicianName: "",
  /** Only used when editing: the status to move the job to on save. */
  status: "",
};

/** Brand and model with typos mended once the field is left ("iphne 12promax" → iPhone, 12 Pro Max). */
function correctedDevice(f: { deviceBrand: string; deviceModel: string }) {
  const { brand, model } = autoCorrectDevice(f.deviceBrand, f.deviceModel);
  return { deviceBrand: brand, deviceModel: model };
}

/** Under the money of a record-only job: where its money is counted instead. */
function RecordOnlyNote() {
  return (
    <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
      {"Record only: no money goes into a wallet. Type the day's repair money as Daily Service Income."}
    </p>
  );
}

export default function RepairsPage() {
  const cur = useCurrency();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [summary, setSummary] = useState<Summary>({ total: 0, inWorkflow: 0, completed: 0, delivered: 0, month: "" });
  // Empty means "this month", which the server works out in the shop's own timezone.
  const [month, setMonth] = useState("");
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [showNew, setShowNew] = useNewModal();
  const [showOptional, setShowOptional] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestions>({ brands: [], pairs: [] });
  // The Service Tech users a job can be given to.
  const [technicians, setTechnicians] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    api<{ serviceTechs: { id: string; name: string }[] }>("/api/v1/repairs/technicians").then((d) => setTechnicians(d.serviceTechs)).catch(() => {});
  }, []);
  const [busy, setBusy] = useState(false);
  const [quickSaving, setQuickSaving] = useState<string | null>(null);
  const [working, setWorking] = useState<Job | null>(null);
  const [move, setMove] = useState({ status: "", finalCost: "", walletId: "", notes: "" });
  const [moveLines, setMoveLines] = useState<CostDraft[]>([]);
  const [form, setForm] = useState(blankForm);
  const [paying, setPaying] = useState<Job | null>(null);
  const [pay, setPay] = useState({ finalCost: "", walletId: "" });
  // Every cost line on the job being paid. Adding one appends; it does not replace the list.
  const [payLines, setPayLines] = useState<CostDraft[]>([]);
  const [editing, setEditing] = useState<Job | null>(null);
  // The repair the owner is about to delete, and why.
  const [deleting, setDeleting] = useState<Job | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [edit, setEdit] = useState(blankForm);
  const [voucher, setVoucher] = useState<RepairVoucherData | null>(null);
  // A repair just finished, on a phone, whose customer can be rung to come and collect it.
  const [calling, setCalling] = useState<{ jobNo: string; name: string; phone: string } | null>(null);
  const [voucherText, setVoucherText] = useState<(Pick<RepairVoucherSettings, "tagline" | "terms" | "qrCaption"> & { language: AppLanguage }) | null>(null);
  const { push } = useToast();
  const { hasPerm, defaultBranchId, me } = useAuth();
  // Changes kept on this device without the internet (Sync later / Offline), shown on the list.
  const userId = me?.user.id;
  const repairOps = useRepairOps(userId);
  /** Sent at once, or kept on this device when there is no internet (see offlineRepairs.ts). */
  const send = (kind: RepairOpKind, jobRef: string, body: Record<string, unknown>, current?: Job) =>
    repairAction<Job>(userId, kind, jobRef, body, { current, by: me?.user.name });
  // Handing a phone back and marking it paid take money into a wallet; someone who cannot
  // see wallets (a technician) is not offered either.
  // Record only (Settings → Repairs): no wallet on a job; the day's money is typed as Daily
  // Service Income, so anyone who may update a job can close it.
  const [recordOnly, setRecordOnly] = useState(false);
  const seesWallets = hasPerm("wallet.view");
  const canTakeMoney = seesWallets || recordOnly;
  // A shop phone (trade-in) is never handed back or charged here: its repair is finished from
  // Purchases → Trade-in, which adds the cost onto the phone.
  const moves = (from: string, shopPhone?: string | null) => nextStatuses(from)
    .filter((s) => (canTakeMoney || s !== "DELIVERED") && (!shopPhone || (s !== "DELIVERED" && s !== "CANCELLED")));

  function voucherFor(job: Job): RepairVoucherData {
    return {
      jobNo: job.jobNo,
      at: job.receivedAt,
      shopName: me?.business?.name ?? "Mahar Mini POS",
      shopLogo: me?.business?.logoUrl ?? undefined,
      shopPhone: me?.business?.phone ?? undefined,
      shopAddress: me?.business?.address ?? undefined,
      customerName: job.customerName ?? undefined,
      customerPhone: job.customerPhone ?? undefined,
      deviceBrand: job.deviceBrand,
      deviceModel: job.deviceModel,
      imei: job.imei ?? undefined,
      accessories: job.accessories ?? undefined,
      problem: job.problem,
      status: job.status,
      deliveredAt: job.deliveredAt,
      estimatedCost: Number(job.estimatedCost) / 100,
      finalCost: Number(job.finalCost) / 100,
      paidAmount: Number(job.paidAmount) / 100,
      receivedByName: job.receivedByName,
      // Built from wherever the app is being used, so the QR follows the shop's own domain.
      trackUrl: job.trackToken ? `${window.location.origin}/track/${job.trackToken}` : undefined,
      // In the shop's currency and language, whatever language this screen is in.
      currency: me?.business?.currency ?? "MMK",
      language: currencyLanguage(me?.business?.currency),
      ...(voucherText ?? {}),
    };
  }

  function openVoucher(job: Job) {
    setVoucher(voucherFor(job));
  }

  // How this shop gets its parts (Settings → Repair parts): bought per job hides the stock picker.
  const [partsFlow, setPartsFlow] = useState<RepairParts>("stock");
  const [showDaily, setShowDaily] = useState(false);
  const canSeeProfit = hasPerm("report.view") || hasPerm("item.manage");
  useEffect(() => {
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${REPAIR_FLOW_KEY}`)
      .then((d) => { const f = parseRepairFlow(d.settings[REPAIR_FLOW_KEY]); setPartsFlow(f.parts); setRecordOnly(f.money === "record"); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    api<RepairVoucherSettings & { printLanguage: AppLanguage }>("/api/v1/settings/repair-voucher")
      .then(({ tagline, terms, qrCaption, printLanguage }) => setVoucherText({ tagline, terms, qrCaption, language: printLanguage }))
      .catch(() => {});
  }, []);

  const load = useCallback(() => {
    const params = new URLSearchParams({ pageSize: "1000" });
    if (q.trim()) params.set("q", q.trim());
    if (status) params.set("status", status);
    if (month) params.set("month", month);
    // The list is the same month as the counts. A search looks through every month, so a
    // customer's old job is still found.
    const oneMonth = !q.trim();
    if (oneMonth) params.set("listMonth", "1");
    const all = "/api/v1/repairs?pageSize=1000";
    const url = `/api/v1/repairs?${params}`;
    api<{ jobs: Job[]; summary: Summary }>(url)
      .catch(async (e) => {
        // No internet: the whole list kept on this device, with the filters worked out here.
        if (!keepsRepairs() || !isNetworkError(e) || url === all) throw e;
        const kept = await api<{ jobs: Job[] }>(all);
        const shownMonth = month || monthOf(new Date().toISOString());
        return { jobs: filterJobs(kept.jobs, { q, status, month: oneMonth ? shownMonth : "" }), summary: summarize(kept.jobs, shownMonth) };
      })
      .then((d) => { setJobs(d.jobs); setSummary(d.summary); })
      .catch((e) => push(isNetworkError(e) ? "No internet, and this list was not kept on this device yet." : e.message, "error"));
    if (userId) topUpNumbers(userId).catch(() => {});
    if (seesWallets) api<Wallet[]>("/api/v1/wallets").then(setWallets).catch(() => {});
  }, [push, q, status, month, seesWallets, userId]);

  useEffect(load, [load]);
  // Kept changes just sent (Sync now, or the internet back): the list is read again from the server.
  const keptBefore = useRef(repairOps.length);
  useEffect(() => {
    if (repairOps.length < keptBefore.current) load();
    keptBefore.current = repairOps.length;
  }, [repairOps.length, load]);

  useEffect(() => {
    if (!(showNew && hasPerm("repair.create")) && !editing) return;
    api<Suggestions>("/api/v1/repairs/device-suggestions").then(setSuggestions).catch(() => {});
  }, [showNew, editing, hasPerm]);

  /** Models seen with the brand being typed come first; the rest follow. */
  const modelSuggestions = useMemo(() => {
    const brand = (editing ? edit.deviceBrand : form.deviceBrand).trim().toLowerCase();
    const matched = suggestions.pairs.filter((p) => p.brand.trim().toLowerCase() === brand).map((p) => p.model);
    const rest = brand ? [] : suggestions.pairs.map((p) => p.model);
    return [...new Set([...matched, ...rest])].slice(0, 120);
  }, [editing, edit.deviceBrand, form.deviceBrand, suggestions]);

  async function create() {
    const auto = intakePrintPlan(repairAutoPrint()) === "print";
    // Opened in the click, before the save, so the browser still allows the print window.
    const printTarget = auto ? openPrintWindow() : null;
    setBusy(true);
    try {
      const { job, kept } = await send("create", "new", {
          ...form,
          // Sent explicitly so a multi-branch shop books the job against the branch the
          // person is actually working in.
          branchId: defaultBranchId || undefined,
          estimatedCost: form.estimatedCost || "0",
          depositAmount: form.depositAmount || "0",
          depositWalletId: recordOnly ? undefined : (form.depositWalletId || undefined),
          promisedAt: form.promisedAt || undefined,
          customerName: form.customerName || undefined,
          customerPhone: form.customerPhone || undefined,
          imei: form.imei || undefined,
          accessories: form.accessories || undefined,
          intakeCondition: form.intakeCondition || undefined,
          notes: form.notes || undefined,
          technicianName: form.technicianName || undefined,
      });
      if (form.technicianName && STARTS_WORK.includes(job.status)) {
        await send("status", job.id, { status: "IN_PROGRESS" }, job).catch(() => {});
        job.status = "IN_PROGRESS";
      }
      push(kept ? "Repair kept on this device; it is sent when the internet is back" : "Repair job created");
      setShowNew(false);
      setShowOptional(false);
      const slip = voucherFor(job);
      if (auto) {
        void printRepairVoucher(slip, printTarget).then((ok) => {
          if (!ok) push("The browser blocked the print window. Allow pop-ups for this site and try again.", "error");
        });
      }
      setVoucher(slip);
      setForm(blankForm);
      load();
    } catch (e) {
      printTarget?.close();
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  /** Typing "iPhone 13 Pro Max" into Brand keeps "iPhone" there and moves "13 Pro Max" to
   *  Model, then puts the cursor in Model so the rest of the name lands where it belongs. */
  function onBrandTyped(value: string, model: string, set: (brand: string, model: string) => void, modelId: string) {
    const split = splitBrandModel(value, suggestions.brands);
    if (!split) {
      set(value, model);
      return;
    }
    const nextModel = model.trim() ? `${split.model} ${model}` : split.model;
    set(split.brand, nextModel);
    window.requestAnimationFrame(() => {
      const input = document.getElementById(modelId) as HTMLInputElement | null;
      if (!input) return;
      input.focus();
      input.setSelectionRange(split.model.length, split.model.length);
    });
  }

  function startPay(job: Job) {
    setPaying(job);
    setPayLines(linesFromJob(job.costItems, job.partsCost));
    setPay({
      finalCost: String((Number(job.finalCost) || Number(job.estimatedCost) || 0) / 100),
      walletId: wallets.find((w) => w.currency === cur)?.id ?? "",
    });
  }

  async function savePay() {
    if (!paying) return;
    setBusy(true);
    try {
      // Parts picked from stock go out now, with the payment, and not before.
      const parts = pickedParts(payLines);
      const { job: paid, kept } = await send("pay", paying.id, {
        finalCost: pay.finalCost || undefined,
        ...(!recordOnly || parts.length > 0 ? {
          costItems: costItemsPayload(payLines),
          // The aggregate also keeps the existing offline overlay's parts total current.
          partsCost: minorToInput(linesTotalMinor(payLines)),
        } : {}),
        ...(parts.length > 0 ? { parts } : {}),
        // Record only keeps the fee on the job. The picker is hidden, and the id must not go either.
        ...(recordOnly ? {} : { walletId: pay.walletId || undefined }),
      }, paying);
      if (kept) push("Payment kept on this device; it is sent when the internet is back");
      setPaying(null);
      // Straight to the voucher, which now reads ရှင်းပြီး, ready to print.
      openVoucher({ ...paying, finalCost: paid.finalCost, paidAmount: paid.paidAmount });
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(job: Job) {
    setEditing(job);
    setEdit({
      ...blankForm,
      customerName: job.customerName ?? "",
      customerPhone: job.customerPhone ?? "",
      deviceBrand: job.deviceBrand,
      deviceModel: job.deviceModel,
      imei: job.imei ?? "",
      accessories: job.accessories ?? "",
      problem: job.problem,
      intakeCondition: job.intakeCondition ?? "",
      priority: job.priority || "NORMAL",
      estimatedCost: String(Number(job.estimatedCost) / 100),
      promisedAt: job.promisedAt ? job.promisedAt.slice(0, 10) : "",
      notes: job.notes ?? "",
      technicianName: job.technicianName ?? "",
      status: job.status,
    });
  }

  async function doDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      if (isLocalJob(deleting.id)) {
        if (userId) discardLocalRepair(userId, deleting.id);
      } else {
        await api(`/api/v1/repairs/${deleting.id}`, { method: "DELETE", body: { reason: deleteReason.trim() || undefined } });
      }
      push(`${deleting.jobNo} deleted`);
      setDeleting(null);
      setEditing(null);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!editing) return;
    setBusy(true);
    try {
      await send("details", editing.id, {
          customerName: edit.customerName,
          customerPhone: edit.customerPhone,
          deviceBrand: edit.deviceBrand,
          deviceModel: edit.deviceModel,
          imei: edit.imei,
          accessories: edit.accessories,
          problem: edit.problem,
          intakeCondition: edit.intakeCondition,
          priority: edit.priority,
          estimatedCost: edit.estimatedCost || "0",
          promisedAt: edit.promisedAt,
          notes: edit.notes,
          technicianName: edit.technicianName,
      }, editing);
      // A status picked here wins; otherwise giving the job to a technician starts the work.
      const to = edit.status !== editing.status ? edit.status
        : edit.technicianName && STARTS_WORK.includes(editing.status) ? "IN_PROGRESS" : "";
      setEditing(null);
      // Handing the device back takes the balance, so that goes on to the full form.
      if (to === "DELIVERED") startMove(editing, to);
      else if (to) {
        await send("status", editing.id, { status: to }, editing)
          .then(() => offerCall({ jobNo: editing.jobNo, customerName: edit.customerName, customerPhone: edit.customerPhone }, to))
          .catch((e) => push(e instanceof Error ? e.message : "Failed", "error"));
      }
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  /** On a phone, a repair marked Completed whose customer left a number offers to ring them.
   *  Without a number, or on a computer, nothing more happens. */
  function offerCall(job: Pick<Job, "jobNo" | "customerName" | "customerPhone">, to: string) {
    const phone = job.customerPhone?.replace(/[^\d+]/g, "");
    if (to !== "DONE" || !phone || !window.matchMedia("(max-width: 1023px)").matches) return;
    setCalling({ jobNo: job.jobNo, name: job.customerName ?? "", phone });
  }

  function startMove(job: Job, to?: string) {
    setWorking(job);
    setMoveLines(linesFromJob(job.costItems, job.partsCost));
    setMove({
      status: to ?? moves(job.status, job.serialId)[0] ?? "",
      // Pre-filled with whatever is known: the final charge if set, otherwise the quote.
      finalCost: String((Number(job.finalCost) || Number(job.estimatedCost) || 0) / 100),
      walletId: wallets.find((w) => w.currency === cur)?.id ?? "",
      notes: "",
    });
  }

  /** A status change straight from the list. Handing a device back takes money, so that one
   *  still goes through the full form. */
  async function quickStatus(job: Job, to: string) {
    if (!to || to === job.status) return;
    if (to === "DELIVERED") {
      startMove(job, to);
      return;
    }
    setQuickSaving(job.id);
    try {
      await send("status", job.id, { status: to }, job);
      // No toast: the pill changing colour is confirmation enough.
      offerCall(job, to);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setQuickSaving(null);
    }
  }

  async function applyMove() {
    if (!working || !move.status) return;
    setBusy(true);
    try {
      await send("status", working.id, {
        status: move.status,
        finalCost: move.finalCost || undefined,
        costItems: costItemsPayload(moveLines),
        partsCost: minorToInput(linesTotalMinor(moveLines)),
        ...(move.status === "DELIVERED" && !recordOnly ? { walletId: move.walletId || undefined } : {}),
        notes: move.notes || undefined,
      }, working);
      setWorking(null);
      offerCall(working, move.status);
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!jobs) return <Spinner />;
  // Repairs taken in here and not sent yet are matched to the search and status too.
  // The shared offline overlay knows the single parts total; keep the queued lines too,
  // so reopening a job before Sync now does not lose its itemized cost list.
  const keptCosts = new Map<string, Job["costItems"]>();
  for (const op of repairOps) {
    if ((op.kind === "pay" || op.kind === "status") && Array.isArray(op.body.costItems)) {
      keptCosts.set(op.jobRef, normalizeCostItems(op.body.costItems as ReturnType<typeof costItemsPayload>));
    }
  }
  const shown = overlay(jobs, repairOps)
    .map((j) => keptCosts.has(j.id) ? { ...j, costItems: keptCosts.get(j.id) } : j)
    .filter((j) => !isLocalJob(j.id) || filterJobs([j], { q, status }).length > 0);

  const balance = working
    ? (Number(move.finalCost || 0) * 100 - Number(working.paidAmount)) / 100
    : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <RepairSyncBar />
      <PageHeader
        title={<RepairTabs />}
        lead={
          <>
            <label className="relative min-w-0 basis-full sm:flex-1 sm:basis-auto">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Voucher no, customer, phone, brand, model or IMEI" className="min-h-9 w-full rounded-lg border border-gray-300 bg-white px-3 text-base outline-none focus:border-blue-500 dark:border-gray-700 dark:bg-gray-800 sm:text-sm pl-9" />
            </label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="min-h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm dark:border-gray-700 dark:bg-gray-800 flex-1 sm:w-40 sm:flex-none">
              <option value="">All statuses</option>
              <option value="WORKING">Working (all in work)</option>
              <option value="READY">Waiting to be collected</option>
              <option value="UNPAID">Not paid</option>
              <option value="RETURNED_UNFIXED">Cannot repair, handed back</option>
              {REPAIR_STATUSES.map((s) => <option key={s} value={s}>{REPAIR_STATUS_LABELS[s]}</option>)}
            </select>
          </>
        }
      >
        {canSeeProfit && <Button size="sm" variant="secondary" onClick={() => setShowDaily(true)}>Daily profit</Button>}
        {hasPerm("repair.create") && (
          // A phone has the floating + for this, so the search gets the whole row there.
          <span className="hidden sm:contents"><Button size="sm" onClick={() => setShowNew(true)}><Plus size={16} className="mr-1 inline" />Take in a device</Button></span>
        )}
      </PageHeader>

      {canSeeProfit && <RepairDailyProfit open={showDaily} onClose={() => setShowDaily(false)} />}

      {/* One slim strip: the month's counts and the month they are for, side by side. */}
      <div className="flex items-stretch overflow-hidden rounded-lg border border-gray-200 bg-white text-center dark:border-gray-800 dark:bg-gray-900">
        {[
          { label: "Total", value: summary.total, icon: Wrench, tone: "text-blue-600", status: "" },
          { label: "Working", value: summary.inWorkflow, icon: Clock3, tone: "text-amber-500", status: "WORKING" },
          { label: "Done", value: summary.completed, icon: CheckCircle2, tone: "text-green-600", status: "DONE" },
          // Could not be repaired and still in the shop: shown once there is one, so it is not forgotten.
          ...(summary.cannotRepair ? [{ label: "Cannot Repair", value: summary.cannotRepair, icon: Ban, tone: "text-red-600", status: "CANNOT_REPAIR" }] : []),
          { label: "Delivered", value: summary.delivered, icon: PackageCheck, tone: "text-purple-600", status: "DELIVERED" },
          // Shown once there is one, so the tiles add up to the total.
          ...(summary.cancelled ? [{ label: "Cancelled", value: summary.cancelled, icon: X, tone: "text-gray-500", status: "CANCELLED" }] : []),
        ].map(({ label, value, icon: Icon, tone, status: to }) => (
          <button
            key={label}
            type="button"
            onClick={() => setStatus(to)}
            className={cn("min-w-0 flex-1 border-r border-gray-200 px-1 py-1.5 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800", status === to && to !== "" && "bg-gray-100 dark:bg-gray-800")}
          >
            <div className={cn("flex items-center justify-center gap-1 text-base font-bold tabular-nums", tone)}>
              <Icon size={14} />{value}
            </div>
            <div className="truncate text-[11px] text-gray-500">{label}</div>
          </button>
        ))}
        <input
          type="month"
          aria-label="Summary month"
          title="Devices taken in during the month"
          value={month || summary.month}
          onChange={(e) => setMonth(e.target.value)}
          className="w-[7.5rem] shrink-0 bg-transparent px-2 text-xs sm:w-40 sm:text-sm"
        />
      </div>
      {/* Quick filters for what needs doing next. Money owed is apart from the counts: a job
          owing money is also Done or Delivered. */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setStatus(status === "READY" ? "" : "READY")}
          className={cn("inline-flex items-center gap-1 rounded-full border border-green-200 px-3 py-1 text-xs font-semibold text-green-700 dark:border-green-900", status === "READY" && "bg-green-50 dark:bg-green-950")}
        >
          <PackageCheck size={13} />Waiting to be collected
        </button>
        {!!summary.unpaid && (
          <button
            type="button"
            onClick={() => setStatus(status === "UNPAID" ? "" : "UNPAID")}
            className={cn("inline-flex items-center gap-1 rounded-full border border-red-200 px-3 py-1 text-xs font-semibold text-red-600 dark:border-red-900", status === "UNPAID" && "bg-red-50 dark:bg-red-950")}
          >
            <Banknote size={13} />{summary.unpaid} Not paid
          </button>
        )}
        {status !== "" && (
          <button type="button" onClick={() => setStatus("")} className="inline-flex items-center gap-1 rounded-full border border-gray-300 px-3 py-1 text-xs font-medium text-gray-600 dark:border-gray-700 dark:text-gray-300">
            <X size={12} />Show all
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <Card><Empty message="No repair jobs yet." /></Card>
      ) : (
        <Paginated rows={shown} resetKey={[q, status, month]}>{(pageRows) => (
        <Table
          headers={["Date", "Voucher", "Customer", "Device", "Problem", "Status", "Amount", "Collected", ""]}
          rightAlign={[6]}
          grid
          dense
        >
          {pageRows.map((job) => {
            const options = moves(job.status, job.serialId).filter((s) => s !== "DELIVERED");
            const canQuick = hasPerm("repair.update") && options.length > 0;
            const canCollect = hasPerm("repair.update") && moves(job.status, job.serialId).includes("DELIVERED");
            const face = progressFace(job);
            const device = [job.deviceBrand, job.deviceModel].filter(Boolean).join(" ");
            const amount = listAmount(job);
            return (
              <tr key={job.id} className="align-middle">
                <td className="whitespace-nowrap px-1.5 py-1 text-xs tabular-nums">{listDate(job.receivedAt)}</td>
                <td className="whitespace-nowrap px-1.5 py-1 font-mono text-xs font-medium" title={[job.priority !== "NORMAL" ? job.priority : "", job.offline === "pending" ? "Not sent yet" : "", job.offlineError].filter(Boolean).join(" · ")}>
                  {job.jobNo}
                  {job.offline === "pending" && <span className="ml-1 text-amber-600">·</span>}
                  {job.offline === "failed" && <span className="ml-1 text-red-600" title={job.offlineError}>·</span>}
                </td>
                <td className="max-w-[9rem] truncate px-1.5 py-1 text-xs" title={[job.customerName, job.customerPhone, job.serialId ? "Shop phone" : ""].filter(Boolean).join(" · ")}>
                  {job.customerName || "—"}
                </td>
                <td className="max-w-[8rem] truncate px-1.5 py-1 text-xs" title={[device, job.imei, job.technicianName].filter(Boolean).join(" · ")}>
                  {device}
                </td>
                <td className="px-1 py-0.5">
                  <ProblemCell
                    key={`${job.id}:${job.problem}`}
                    problem={job.problem}
                    canEdit={hasPerm("repair.update")}
                    onSave={(problem) => { void send("details", job.id, { problem }, job).then(() => load()).catch((e) => push(e instanceof Error ? e.message : "Failed", "error")); }}
                  />
                </td>
                <td className="whitespace-nowrap px-1.5 py-1">
                  {canQuick ? (
                    <StatusMenu
                      status={job.status}
                      options={options}
                      disabled={quickSaving === job.id}
                      label={face.label}
                      tone={face.tone}
                      icon={faceIcon(face.icon)}
                      onPick={(s) => quickStatus(job, s)}
                    />
                  ) : (
                    <span className={cn("inline-flex items-center gap-1 rounded-full py-0.5 pl-2 pr-1.5 text-[11px] font-semibold", face.tone)} title={REPAIR_STATUS_LABELS[job.status as RepairStatus] ?? job.status}>
                      {faceIcon(face.icon)}{face.label}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-1.5 py-1 text-right text-xs tabular-nums" title={!Number(job.finalCost) && amount ? "estimate" : settled(job) ? "Paid" : ""}>
                  {amount}
                </td>
                <td className="whitespace-nowrap px-1.5 py-1">
                  {job.status === "DELIVERED" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-600 py-0.5 pl-2 pr-1.5 text-[11px] font-semibold text-white">
                      <Hourglass size={11} />Collected
                    </span>
                  ) : canCollect ? (
                    <button
                      type="button"
                      title="Delivered"
                      aria-label="Collected"
                      disabled={quickSaving === job.id}
                      onClick={() => quickStatus(job, "DELIVERED")}
                      className="inline-flex h-6 min-w-8 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-500 hover:border-gray-400 dark:border-gray-600 dark:bg-gray-900"
                    >
                      <ChevronDown size={14} />
                    </button>
                  ) : (
                    <span className="inline-flex h-6 min-w-8 items-center justify-center text-gray-300 dark:text-gray-600" aria-hidden>
                      <ChevronDown size={14} />
                    </span>
                  )}
                </td>
                <td className="px-1 py-1 text-right">
                  <div className="flex justify-end gap-0.5">
                    {/* Just the printer: the row's widest button, and the icon says it. */}
                    <Button variant="ghost" size="sm" onClick={() => openVoucher(job)} title="Voucher" aria-label="Voucher">
                      <Printer size={15} />
                    </Button>
                    {hasPerm("repair.update") && (
                      <Button variant="secondary" size="sm" onClick={() => startEdit(job)}>Edit</Button>
                    )}
                    {job.serialId && job.status !== "DELIVERED" && (
                      <Link href="/purchases?tab=tradein" className="inline-flex items-center rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700">Trade-in</Link>
                    )}
                    {canTakeMoney && hasPerm("repair.update") && job.status !== "CANCELLED" && !settled(job) && !job.serialId && (
                      <Button size="sm" onClick={() => startPay(job)}>Mark as paid</Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </Table>
        )}</Paginated>
      )}

      {/* Shared by the intake and edit forms. */}
      <datalist id="repair-brand-suggestions">
        {suggestions.brands.map((b) => <option key={b} value={b} />)}
      </datalist>
      <datalist id="repair-model-suggestions">
        {modelSuggestions.map((m) => <option key={m} value={m} />)}
      </datalist>

      <Modal
        open={showNew}
        onClose={() => setShowNew(false)}
        title="Take in a device"
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowNew(false)}>Cancel</Button>
            <Button onClick={create} disabled={busy || !form.deviceBrand.trim() || !form.deviceModel.trim() || !form.problem.trim()}>
              {busy ? "Saving…" : "Take it in"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Customer name" value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
            <Input label="Phone" value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} />
            <Input label="Brand" list="repair-brand-suggestions" autoComplete="off" value={form.deviceBrand} onChange={(e) => onBrandTyped(e.target.value, form.deviceModel, (deviceBrand, deviceModel) => setForm({ ...form, deviceBrand, deviceModel }), "repair-model-new")} onBlur={() => setForm((f) => ({ ...f, ...correctedDevice(f) }))} placeholder="Vivo / Oppo / Redmi" />
            <Input id="repair-model-new" label="Model" list="repair-model-suggestions" autoComplete="off" value={form.deviceModel} onChange={(e) => setForm({ ...form, deviceModel: e.target.value })} onBlur={() => setForm((f) => ({ ...f, ...correctedDevice(f) }))} placeholder={form.deviceBrand ? `${form.deviceBrand} model` : "Y28 / A3x / Note 13"} />
            <Input label="Estimated charge" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: e.target.value })} placeholder="0" />
            <Input label="Deposit taken" value={form.depositAmount} onChange={(e) => setForm({ ...form, depositAmount: e.target.value })} placeholder="0" />
          </div>
          <Input label="Problem" value={form.problem} onChange={(e) => setForm({ ...form, problem: e.target.value })} placeholder="Screen cracked, no display" />
          <TechnicianPicker techs={technicians} value={form.technicianName} onChange={(technicianName) => setForm({ ...form, technicianName })} canAddUser={hasPerm("users.manage")} />
          {Number(form.depositAmount) > 0 && !recordOnly && (
            <Select label="Deposit went into" value={form.depositWalletId} onChange={(e) => setForm({ ...form, depositWalletId: e.target.value })}>
              <option value="">Choose…</option>
              {wallets.filter((w) => w.currency === cur).map((w) => (
                <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>
              ))}
            </Select>
          )}

          <button type="button" className="text-sm font-medium text-blue-600 hover:underline" onClick={() => setShowOptional((v) => !v)}>
            {showOptional ? "Hide optional details" : "Add optional details"}
          </button>
          {showOptional && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <Input label="IMEI / serial" value={form.imei} onChange={(e) => setForm({ ...form, imei: e.target.value })} />
                <Select label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                  {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                </Select>
                <Input label="Promised date" type="date" value={form.promisedAt} onChange={(e) => setForm({ ...form, promisedAt: e.target.value })} />
              </div>
              <Input label="Intake condition" value={form.intakeCondition} onChange={(e) => setForm({ ...form, intakeCondition: e.target.value })} placeholder="Screen crack, water mark, body condition" />
              <Input
                label="Came in with"
                value={form.accessories}
                onChange={(e) => setForm({ ...form, accessories: e.target.value })}
                placeholder="Case, SIM, memory card"
              />
              <p className="text-xs text-gray-500">
                Write down what came with the device. It is the answer if anyone asks later.
              </p>
              <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          )}
        </div>
      </Modal>

      <Modal open={Boolean(paying)} onClose={() => setPaying(null)} title={paying ? `Mark as paid — ${paying.jobNo}` : ""}>
        {paying && (() => {
          const charge = Math.round(Number(pay.finalCost || 0) * 100);
          const toCollect = Math.max(0, charge - Number(paying.paidAmount));
          const cost = Number(linesTotalMinor(payLines));
          const hasParts = payLines.some((line) => line.itemId);
          const costProblem = recordOnly && !hasParts ? "" : costLineError(payLines);
          const picked: Record<string, number> = {};
          for (const line of payLines) if (line.itemId) picked[line.itemId] = (picked[line.itemId] ?? 0) + 1;
          return (
            <div className="space-y-3">
              <Input
                label="Final charge"
                value={pay.finalCost}
                inputMode="decimal"
                disabled={paying.status === "DELIVERED"}
                onChange={(e) => setPay({ ...pay, finalCost: e.target.value })}
              />
              {/* Taking a part from stock needs the internet and a job on the server. */}
              {paying.status !== "DELIVERED" && partsFlow === "stock" && !isLocalJob(paying.id) && (
                <RepairPartPicker
                  branchId={paying.branchId}
                  picked={picked}
                  onPick={(part) => setPayLines((prev) => [
                    ...prev,
                    { id: newCostItemId(), name: part.name, amount: minorToInput(part.costPrice), pending: true, itemId: part.id },
                  ])}
                />
              )}
              {/* What the repair cost the shop, one part per line, so the next one is added. */}
              {(!recordOnly || hasParts) && <RepairCostLines lines={payLines} onChange={setPayLines} />}
              {charge > 0 && !recordOnly && (
                <div className="flex justify-between rounded-lg bg-emerald-50 px-3 py-2 text-sm dark:bg-emerald-900/20">
                  <span>Profit</span>
                  <b className={cn("tabular-nums", charge - cost < 0 ? "text-red-600" : "text-emerald-700 dark:text-emerald-300")}>{fmtMoney(String(charge - cost))}</b>
                </div>
              )}
              <Card className="space-y-1 bg-gray-50 text-sm dark:bg-gray-800/50">
                <div className="flex justify-between"><span>Already paid (deposit)</span><b className="tabular-nums">{fmtMoney(paying.paidAmount)}</b></div>
                <div className="flex justify-between border-t border-gray-200 pt-1 dark:border-gray-700">
                  <span>To collect now</span>
                  <b className="tabular-nums text-green-600">{fmtMoney(String(toCollect))}</b>
                </div>
              </Card>
              {recordOnly && <RecordOnlyNote />}
              {toCollect > 0 && !recordOnly && (
                <div>
                  <Select label="Paid into" value={pay.walletId} onChange={(e) => setPay({ ...pay, walletId: e.target.value })}>
                    <option value="">Choose…</option>
                    {wallets.filter((w) => w.currency === cur).map((w) => (
                      <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>
                    ))}
                  </Select>
                  {(() => { const w = wallets.find((x) => x.id === pay.walletId); return w ? (
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300"><BrandChip name={w.name} logo={w.logoUrl} color={w.color} size="sm" /><span className="font-medium">{w.name}</span></div>
                  ) : null; })()}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" onClick={() => setPaying(null)}>Cancel</Button>
                <Button onClick={savePay} disabled={busy || charge <= 0 || (toCollect > 0 && !pay.walletId && !recordOnly) || Boolean(costProblem)}>
                  {busy ? "Saving…" : "Mark as paid"}
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `${editing.jobNo}` : ""} wide
        footer={editing && (
          <>
            {me?.user.roleName === "Owner" && !editing.serialId && (
              <Button variant="danger" className="mr-auto" onClick={() => { setDeleteReason(""); setDeleting(editing); }}>Delete</Button>
            )}
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveEdit} disabled={busy || !edit.deviceBrand.trim() || !edit.deviceModel.trim() || !edit.problem.trim()}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        )}>
        {editing && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Customer name" value={edit.customerName} onChange={(e) => setEdit({ ...edit, customerName: e.target.value })} />
              <Input label="Phone" value={edit.customerPhone} onChange={(e) => setEdit({ ...edit, customerPhone: e.target.value })} />
              <Input label="Brand" list="repair-brand-suggestions" autoComplete="off" value={edit.deviceBrand} onChange={(e) => onBrandTyped(e.target.value, edit.deviceModel, (deviceBrand, deviceModel) => setEdit({ ...edit, deviceBrand, deviceModel }), "repair-model-edit")} onBlur={() => setEdit((x) => ({ ...x, ...correctedDevice(x) }))} />
              <Input id="repair-model-edit" label="Model" list="repair-model-suggestions" autoComplete="off" value={edit.deviceModel} onChange={(e) => setEdit({ ...edit, deviceModel: e.target.value })} onBlur={() => setEdit((x) => ({ ...x, ...correctedDevice(x) }))} />
              <Input label="IMEI / serial" value={edit.imei} onChange={(e) => setEdit({ ...edit, imei: e.target.value })} />
              <Select label="Status" value={edit.status} disabled={moves(editing.status, editing.serialId).length === 0} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                {[editing.status as RepairStatus, ...moves(editing.status, editing.serialId)].map((s) => <option key={s} value={s}>{REPAIR_STATUS_LABELS[s] ?? s}</option>)}
              </Select>
              <Select label="Priority" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: e.target.value })}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </div>
            <Input label="Problem" value={edit.problem} onChange={(e) => setEdit({ ...edit, problem: e.target.value })} />
            <TechnicianPicker techs={technicians} value={edit.technicianName} onChange={(technicianName) => setEdit({ ...edit, technicianName })} canAddUser={hasPerm("users.manage")} />
            <Input label="Intake condition" value={edit.intakeCondition} onChange={(e) => setEdit({ ...edit, intakeCondition: e.target.value })} />
            <Input label="Came in with" value={edit.accessories} onChange={(e) => setEdit({ ...edit, accessories: e.target.value })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Estimated charge"
                value={edit.estimatedCost}
                disabled={editing.status === "DELIVERED" || editing.status === "CANCELLED"}
                onChange={(e) => setEdit({ ...edit, estimatedCost: e.target.value })}
              />
              <Input label="Promised date" type="date" value={edit.promisedAt} onChange={(e) => setEdit({ ...edit, promisedAt: e.target.value })} />
            </div>
            <Input label="Notes" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
          </div>
        )}
      </Modal>

      <Modal open={Boolean(calling)} onClose={() => setCalling(null)} title={calling ? `${calling.jobNo} — Completed` : ""}>
        {calling && (
          <div className="space-y-4">
            <p className="text-sm">Call the customer to come and collect it?</p>
            <div className="rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-800">
              {calling.name && <div className="font-medium">{calling.name}</div>}
              <div className="tabular-nums text-gray-600 dark:text-gray-300">{calling.phone}</div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setCalling(null)}>Not now</Button>
              <a
                href={`tel:${calling.phone}`}
                onClick={() => setCalling(null)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-green-600 px-4 text-sm font-semibold text-white hover:bg-green-700"
              >
                <Phone size={16} />Call
              </a>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={Boolean(working)} onClose={() => setWorking(null)} title={working ? `${working.jobNo} — ${working.deviceBrand} ${working.deviceModel}` : ""}
        footer={working && (
          <>
            <Button variant="secondary" onClick={() => setWorking(null)}>Cancel</Button>
            <Button onClick={applyMove} disabled={busy || !move.status || Boolean(costLineError(moveLines))}>{busy ? "Saving…" : "Save"}</Button>
          </>
        )}>
        {working && (
          <div className="space-y-3">
            <Select label="Move to" value={move.status} onChange={(e) => setMove({ ...move, status: e.target.value })}>
              {moves(working.status, working.serialId).map((s) => <option key={s} value={s}>{REPAIR_STATUS_LABELS[s]}</option>)}
            </Select>
            <Input label="Final charge" value={move.finalCost} onChange={(e) => setMove({ ...move, finalCost: e.target.value })} />
            <RepairCostLines lines={moveLines} onChange={setMoveLines} />

            {move.status === "DELIVERED" && (
              <>
                <Card className="space-y-1 bg-gray-50 text-sm dark:bg-gray-800/50">
                  <div className="flex justify-between"><span>Final charge</span><b className="tabular-nums">{fmtMoney(String(Math.round(Number(move.finalCost || 0) * 100)))}</b></div>
                  <div className="flex justify-between"><span>Already paid (deposit)</span><b className="tabular-nums">{fmtMoney(working.paidAmount)}</b></div>
                  <div className="flex justify-between border-t border-gray-200 pt-1 dark:border-gray-700">
                    <span>To collect now</span>
                    <b className="tabular-nums text-green-600">{fmtMoney(String(Math.round(balance * 100)))}</b>
                  </div>
                </Card>
                {recordOnly && <RecordOnlyNote />}
                {balance > 0 && !recordOnly && (
                  <div>
                    <Select label="Balance paid into" value={move.walletId} onChange={(e) => setMove({ ...move, walletId: e.target.value })}>
                      <option value="">Choose…</option>
                      {wallets.filter((w) => w.currency === cur).map((w) => (
                        <option key={w.id} value={w.id}>{w.name} ({fmtMoney(w.currentBalance)})</option>
                      ))}
                    </Select>
                    {(() => { const w = wallets.find((x) => x.id === move.walletId); return w ? (
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300"><BrandChip name={w.name} logo={w.logoUrl} color={w.color} size="sm" /><span className="font-medium">{w.name}</span></div>
                    ) : null; })()}
                  </div>
                )}
              </>
            )}

            <Input label="Notes" value={move.notes} onChange={(e) => setMove({ ...move, notes: e.target.value })} />
          </div>
        )}
      </Modal>

      <Modal open={Boolean(deleting)} onClose={() => setDeleting(null)} title={deleting ? `Delete ${deleting.jobNo}?` : ""}>
        {deleting && (
          <div className="space-y-3">
            <p className="text-sm">{deleting.deviceBrand} {deleting.deviceModel}{deleting.customerName ? ` · ${deleting.customerName}` : ""}</p>
            <p className="text-sm text-gray-600 dark:text-gray-300">The repair disappears from the list and reports. The audit log keeps a record.</p>
            {Number(deleting.paidAmount) > 0 && (
              <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                Money taken on it comes back out of the wallet: {fmtMoney(deleting.paidAmount)}
              </p>
            )}
            <Input label="Reason (optional)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button variant="danger" onClick={doDelete} disabled={busy}>{busy ? "Deleting…" : "Delete"}</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Closing clears the voucher, so a later print of another page does not pick it up. */}
      <Modal open={Boolean(voucher)} onClose={() => setVoucher(null)} title={voucher?.status === "DELIVERED" ? "Repair receipt" : "Repair voucher"}>
        {voucher && (
          <div className="space-y-3">
            {/* What will print, on a paper-white strip the width of the roll. */}
            <div className="max-h-[55vh] overflow-y-auto rounded-lg bg-gray-100 p-3 dark:bg-gray-800">
              <div className="mx-auto w-[80mm] max-w-full bg-white py-2 shadow">
                <RepairVoucherSlip data={voucher} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {/* The voucher closes once it is sent to print; the print window closes itself after. */}
              <Button variant="secondary" onClick={() => { void printRepairVoucher(voucher).then((ok) => { if (ok) setVoucher(null); else push("The browser blocked the print window. Allow pop-ups for this site and try again.", "error"); }); }}>
                <Printer size={16} className="mr-1 inline" />Print voucher
              </Button>
              <Button onClick={() => setVoucher(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
      {voucher && <RepairVoucher data={voucher} />}
    </div>
  );
}
