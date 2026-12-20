"use client";

import { businessDateOf, todayBusinessDate } from "@/lib/dates";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { categoryChoices, inCategoryChoice } from "@/lib/categoryChoice";
import { Button, Card, Input, Modal, Select, Table, Empty, StatCard, cn, useToast } from "@/components/ui";
import { Paginated } from "@/components/Pager";
import { ImeiAdjustFields } from "@/components/ImeiTools";
import { useAuth, useCurrency } from "@/components/AppShell";
import { MOVEMENT_LABELS, STOCK_REASONS, type StockReason } from "@/lib/stockReasons";
import { partModelCodes, repairFitsPart } from "@/lib/partMatch";

/** Stock tools for the Items page (the Stock page merged into it): the Adjust form — what
 *  happened, how many, IMEIs for a tracked phone, the repair job or walk-in a part went to —
 *  and the day's or month's stock movements. */

/** Today in the shop's own time zone, always YYYY-MM-DD for the period picker. */
function today(): string {
  return todayBusinessDate();
}
/** Moves a day ("YYYY-MM-DD") or a month ("YYYY-MM") back or forward. */
function shiftPeriod(value: string, step: number): string {
  if (value.length === 7) {
    const [y, m] = value.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + step, 1));
    return d.toISOString().slice(0, 7);
  }
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + step);
  return d.toISOString().slice(0, 10);
}

interface RepairJobOption {
  id: string; jobNo: string; status: string; deviceBrand: string; deviceModel: string; customerName?: string; receivedAt?: string;
}

/** Jobs a part can still go into: taken in and not yet finished. */
const STILL_REPAIRING = new Set(["RECEIVED", "CHECKING", "IN_PROGRESS", "WAITING_PARTS"]);
const JOB_STATUS_LABEL: Record<string, string> = { RECEIVED: "Taken in", CHECKING: "Checking", IN_PROGRESS: "In progress", WAITING_PARTS: "Waiting part" };

/** Pick the repair a part went into: search by voucher no, model, brand or customer; newest first. */
/** Who a part went to when there is no repair voucher: a walk-in, by name, phone and device. */
interface WalkIn { name: string; phone: string; device: string }

function RepairJobPicker({ jobs, value, onChange, walkIn, onWalkIn, partName, returning }: {
  jobs: RepairJobOption[]; value: string; onChange: (id: string) => void;
  /** The part is coming back from the job, not going into it. */
  returning?: boolean;
  /** The part being taken out: repairs of a phone it names come first, as suggestions. */
  partName?: string;
  walkIn: WalkIn | null; onWalkIn: (w: WalkIn | null) => void;
}) {
  const [q, setQ] = useState("");
  const picked = jobs.find((j) => j.id === value);
  const field = "min-h-9 w-full rounded-lg border border-gray-300 bg-white px-2 text-base dark:border-night-700 dark:bg-night-800 sm:text-sm";
  if (walkIn) {
    return (
      <div>
        <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-zinc-300">Walk-in (no repair voucher)</span>
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2 dark:border-amber-800 dark:bg-amber-950/30">
          <div className="grid grid-cols-2 gap-2">
            <input value={walkIn.name} onChange={(e) => onWalkIn({ ...walkIn, name: e.target.value })} placeholder="Customer" className={field} />
            <input value={walkIn.phone} onChange={(e) => onWalkIn({ ...walkIn, phone: e.target.value })} placeholder="Phone" inputMode="tel" className={field} />
          </div>
          <input value={walkIn.device} onChange={(e) => onWalkIn({ ...walkIn, device: e.target.value })} placeholder="Device, e.g. Vivo Y17s" className={field} />
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-500 dark:text-zinc-400">All optional — kept on the stock record.</span>
            <button type="button" className="text-brand-600 dark:text-brand-400" onClick={() => onWalkIn(null)}>Change</button>
          </div>
        </div>
      </div>
    );
  }
  const needle = q.trim().toLowerCase().replace(/\s+/g, "");
  const codes = partModelCodes(partName ?? "");
  const fits = (j: RepairJobOption) => repairFitsPart(j, codes);
  // Only repairs that matter: the ones the search finds, or before any search the ones of
  // a phone the part names. Never the whole list, and five at most.
  const matches = jobs
    .filter((j) => needle
      ? `${j.jobNo}${j.deviceBrand}${j.deviceModel}${j.customerName ?? ""}`.toLowerCase().replace(/\s+/g, "").includes(needle)
      : fits(j))
    .sort((a, b) => Number(fits(b)) - Number(fits(a)))
    .slice(0, 5);
  return (
    <div>
      <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-zinc-300">{returning ? "Back from repair job (optional, takes the part cost off it)" : "Repair ID (မရွေးလည်း ရသည် — ရွေးရင် ပြင်ခ ထဲ ပေါင်းပါမည်)"}</span>
      {picked ? (
        <div className="flex items-center gap-2 rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-sm dark:border-brand-800 dark:bg-brand-950/40">
          <span className="min-w-0 flex-1 truncate"><b>{picked.jobNo}</b> · {picked.deviceBrand} {picked.deviceModel}{picked.customerName ? ` · ${picked.customerName}` : ""}</span>
          <button type="button" className="shrink-0 text-xs text-brand-600 dark:text-brand-400" onClick={() => onChange("")}>Change</button>
        </div>
      ) : (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Voucher no or model, e.g. MS1215 or A17K"
            className="min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-base dark:border-night-700 dark:bg-night-800 sm:text-sm" />
          {(matches.length > 0 || needle) && <div className="mt-1 divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-night-800 dark:border-night-700">
            {matches.map((j) => (
              <button key={j.id} type="button" onClick={() => { onChange(j.id); setQ(""); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 dark:hover:bg-night-800">
                <span className="min-w-0 flex-1 truncate"><b>{j.deviceBrand} {j.deviceModel}</b>{j.customerName ? ` · ${j.customerName}` : ""} <span className="text-xs text-gray-400 dark:text-zinc-500">{j.jobNo}</span></span>
                {fits(j) && <span className="shrink-0 rounded bg-green-100 px-1.5 text-[11px] font-medium text-green-700 dark:bg-green-900/40 dark:text-green-300">Suggested</span>}
                <span className="shrink-0 text-xs text-gray-500 dark:text-zinc-400">{JOB_STATUS_LABEL[j.status] ?? j.status}</span>
              </button>
            ))}
            {matches.length === 0 && <p className="px-3 py-2 text-xs text-gray-400 dark:text-zinc-500">{jobs.length ? "No repair matches" : "No repairs waiting"}</p>}
          </div>}
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <p className="text-xs text-gray-500 dark:text-zinc-400">Type the voucher no or model to find the repair.</p>
            {!returning && <button type="button" onClick={() => { onChange(""); onWalkIn({ name: "", phone: "", device: "" }); }} className="shrink-0 rounded-md border border-amber-300 px-2 py-1 text-xs font-medium text-amber-800 dark:border-amber-800 dark:text-amber-300">
              Walk-in (no voucher)
            </button>}
          </div>
        </>
      )}
    </div>
  );
}

/** An item's stock, as /api/v1/stock gives it. */
export interface StockLevel {
  itemId: string; name: string; sku: string; unit?: string; category?: string;
  minStock: number; costPrice: string; sellingPrice: string; totalQty: number; low: boolean;
  byBranch: { branchId: string; quantity: number }[];
  /** IMEI-tracked phone, and how many of its units on the shelf have an IMEI recorded. */
  trackSerial?: boolean; imeiInStock?: number;
}
interface Movement {
  id: string; type: string; quantity: number; qtyAfter: number; notes?: string;
  createdAt: string;
  /** For a delivery: what each unit was bought for, the purchase no and the supplier. */
  bought?: { unitCost: string; txnNo: string; supplier?: string | null } | null;
  item: { name: string; sku: string; costPrice?: string; category?: { name: string; parentName?: string | null } | null };
}

/** The shop's own day ("YYYY-MM-DD") a movement happened on. */
const shopDay = (iso: string) =>
  businessDateOf(new Date(iso));
/** What the units moved are worth: a delivery at the price it was bought for, anything else at
 *  the item's cost price now. In minor units. */
const costOf = (m: Movement) => BigInt(Math.abs(m.quantity)) * BigInt(m.bought?.unitCost ?? m.item.costPrice ?? "0");

/** Adjust one item's stock, simply: current quantity big, type/step the new quantity,
 *  the difference is worked out, pick a reason, save. Open it with the item; it closes
 *  itself, and calls onDone after a change. Payload to /api/v1/stock is unchanged:
 *  signed quantity = new − current, same reasonType/reason/repairJobId/imeis. */
export function StockAdjustModal({ target: adjustTarget, onClose, onDone }: { target: StockLevel | null; onClose: () => void; onDone: () => void }) {
  const { hasPerm, branches, defaultBranchId, featureEnabled } = useAuth();
  // Without item.manage (a Service Tech) a part only leaves for a repair; the server holds
  // the same line.
  const repairOnly = !hasPerm("item.manage");
  const repairs = featureEnabled("repair");
  const [adjustBranchId, setAdjustBranchId] = useState(() => defaultBranchId || branches[0]?.id || "");
  const current = adjustTarget?.byBranch.find((level) => level.branchId === adjustBranchId)?.quantity ?? 0;
  const [newQty, setNewQty] = useState(() => String(current));
  const [adjustImeis, setAdjustImeis] = useState<string[]>([]);
  const parsed = /^\d+$/.test(newQty.trim()) ? parseInt(newQty.trim(), 10) : NaN;
  const diff = Number.isNaN(parsed) ? 0 : parsed - current;
  // Only reasons that fit the way stock is moving: raising it never offers damage /
  // repair use, lowering it never offers opening stock / returned-in. No change yet
  // (or a serial-tracked phone, which moves by IMEI) shows them all.
  const moveWay: "in" | "out" | null =
    adjustTarget?.trackSerial || diff === 0 ? null : diff > 0 ? "in" : "out";
  // Reason choices in plain Burmese, each mapped to the existing reasonType. The label is
  // sent as the reason text when no note is typed (the API requires words for corrections).
  const reasonOptions = useMemo(() => {
    const all: { value: string; label: string; reasonType: StockReason; way: "in" | "out" | "either" }[] = [
      { value: "count", label: "အရေအတွက်မှား ပြင်ဆင်ခြင်း", reasonType: "CORRECTION", way: "either" },
      { value: "opening", label: "အစလက်ကျန်", reasonType: "CORRECTION", way: "in" },
      { value: "damage", label: "ပျက်စီး", reasonType: "DAMAGE", way: "out" },
      { value: "lost", label: "ပျောက်ဆုံး", reasonType: "CORRECTION", way: "out" },
      { value: "repair", label: "ပြင်ဆင်မှုတွင် သုံးခြင်း", reasonType: "REPAIR_USE", way: "out" },
      { value: "returnOut", label: "ပစ္စည်းပေးသူ ပြန်ပို့ခြင်း", reasonType: "RETURN_OUT", way: "out" },
      { value: "returnIn", label: "လက်ကျန် ပြန်ဝင်ခြင်း", reasonType: "RETURN_IN", way: "in" },
      { value: "other", label: "အခြား", reasonType: "ADJUSTMENT", way: "either" },
    ];
    // Repair USED is always offered: a part can leave for a repair even when the
    // repairs module is off, with or without a Repair ID.
    const allowed = repairOnly
      ? all.filter((o) => o.reasonType === "REPAIR_USE" || o.reasonType === "RETURN_IN")
      : all;
    return moveWay ? allowed.filter((o) => o.way === "either" || o.way === moveWay) : allowed;
  }, [repairOnly, moveWay]);
  const [reasonValue, setReasonValue] = useState(() =>
    repairOnly || /spare|part|lcd|battery|အပို/i.test(adjustTarget?.category ?? "") ? "repair" : "count");
  // If the quantity flips direction past the chosen reason, fall back to the count
  // correction (or the first reason this user may pick, for repair-only staff).
  const reasonOption = reasonOptions.find((o) => o.value === reasonValue)
    ?? reasonOptions.find((o) => o.value === "count")
    ?? reasonOptions[0];
  const reasonType = reasonOption.reasonType;
  // Typing/stepping past the chosen reason's direction switches it to the count
  // correction at once (repair-only staff: the first reason they may pick that way).
  const REASON_WAY: Record<string, "in" | "out" | "either"> = {
    count: "either", opening: "in", damage: "out", lost: "out",
    repair: "out", returnOut: "out", returnIn: "in", other: "either",
  };
  function onNewQty(value: string) {
    setNewQty(value);
    if (adjustTarget?.trackSerial || !/^\d+$/.test(value.trim())) return;
    const nextDiff = parseInt(value.trim(), 10) - current;
    if (nextDiff === 0) return;
    const way = nextDiff > 0 ? "in" : "out";
    if (REASON_WAY[reasonValue] !== "either" && REASON_WAY[reasonValue] !== way) {
      setReasonValue(repairOnly ? (way === "in" ? "returnIn" : "repair") : "count");
      setAdjustImeis([]);
    }
  }
  const direction = STOCK_REASONS.find((r) => r.key === reasonType)?.direction ?? "either";
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [repairJobId, setRepairJobId] = useState("");
  const [walkIn, setWalkIn] = useState<WalkIn | null>(null);
  // A tracked phone moves by IMEI: the units picked or typed, and for a +/− correction which way.
  const [adjustWay, setAdjustWay] = useState<"in" | "out">("out");
  const [jobs, setJobs] = useState<RepairJobOption[]>([]);
  const openJobs = useMemo(() => jobs.filter((j) => STILL_REPAIRING.has(j.status)), [jobs]);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const canLinkRepairs = featureEnabled("repair") && hasPerm("repair.view");

  // Jobs a part can still go into: anything not yet handed back or cancelled.
  useEffect(() => {
    if (!adjustTarget || !canLinkRepairs) return;
    api<{ jobs: RepairJobOption[] }>("/api/v1/repairs?pageSize=200")
      .then((d) => setJobs(d.jobs
        .filter((j) => j.status !== "DELIVERED")
        .sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? "") || b.jobNo.localeCompare(a.jobNo))))
      .catch(() => {});
  }, [adjustTarget, canLinkRepairs]);

  /** The signed quantity sent to the API: new − current, or one per IMEI for a tracked phone. */
  function signedQty(): number {
    if (!adjustTarget?.trackSerial) return diff;
    const way = direction === "either" ? adjustWay : direction;
    return way === "out" ? -adjustImeis.length : adjustImeis.length;
  }
  const qty = signedQty();
  // An out-only reason (damaged, repair…) cannot raise stock, and vice versa.
  const wrongWay = !adjustTarget?.trackSerial && diff !== 0 &&
    ((direction === "out" && diff > 0) || (direction === "in" && diff < 0));
  const invalid = Number.isNaN(parsed) && !adjustTarget?.trackSerial;
  const canSave = !busy && !!adjustBranchId && qty !== 0 && !wrongWay && !invalid;

  async function doAdjust() {
    if (!adjustTarget || !canSave) return;
    setBusy(true);
    try {
      await api("/api/v1/stock", {
        method: "POST",
        body: {
          itemId: adjustTarget.itemId,
          branchId: adjustBranchId,
          quantity: qty,
          imeis: adjustTarget.trackSerial ? adjustImeis : undefined,
          reasonType,
          reason: [
            reasonType === "REPAIR_USE" && walkIn
              ? ["Walk-in", walkIn.name.trim(), walkIn.phone.trim(), walkIn.device.trim()].filter(Boolean).join(" · ")
              : "",
            note.trim() || reasonOption.label,
          ].filter(Boolean).join(" — "),
          repairJobId: reasonType === "REPAIR_USE" && repairJobId && !walkIn ? repairJobId : undefined,
        },
      });
      push("လက်ကျန် ညှိပြီးပါပြီ");
      onClose();
      onDone();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  const step = (by: number) => onNewQty(String(Math.max(0, (Number.isNaN(parsed) ? current : parsed) + by)));
  const diffLabel = qty === 0 ? "မပြောင်းပါ" : qty > 0 ? `+${qty} ခု တိုးမည်` : `${qty} ခု လျော့မည်`;

  return (
    <Modal
      open={!!adjustTarget}
      onClose={onClose}
      title={`လက်ကျန်ညှိမည် · ${adjustTarget?.name ?? ""}`}
      footer={
        <>
          <span className={cn("mr-auto self-center text-sm font-medium tabular-nums", qty > 0 ? "text-green-600 dark:text-emerald-400" : qty < 0 ? "text-red-600 dark:text-red-400" : "text-gray-400 dark:text-zinc-500")}>
            {diffLabel}
          </span>
          <Button variant="secondary" className="min-h-11 px-4" onClick={onClose}>မလုပ်တော့ပါ</Button>
          <Button className="min-h-11 px-6" onClick={doAdjust} disabled={!canSave}>
            {busy ? "သိမ်းနေသည်…" : "သိမ်းမည်"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {branches.length > 1 && (
          <Select label="ဆိုင်ခွဲ" value={adjustBranchId} onChange={(e) => {
            setAdjustBranchId(e.target.value);
            setNewQty(String(adjustTarget?.byBranch.find((level) => level.branchId === e.target.value)?.quantity ?? 0));
            setAdjustImeis([]);
          }}>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </Select>
        )}

        <div className="flex items-end justify-between gap-3 rounded-xl bg-gray-50 px-4 py-3 dark:bg-night-800/60">
          <span className="text-sm text-gray-500 dark:text-zinc-400">လက်ရှိ လက်ကျန်</span>
          <span className="text-3xl font-bold tabular-nums text-gray-900 dark:text-zinc-100">
            {current.toLocaleString()}{adjustTarget?.unit ? <span className="ml-1 text-sm font-medium text-gray-500 dark:text-zinc-400">{adjustTarget.unit}</span> : null}
          </span>
        </div>

        {adjustTarget?.trackSerial ? (
          <>
            {direction === "either" && (
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1 text-sm dark:bg-night-800">
                {(["out", "in"] as const).map((w) => (
                  <button key={w} type="button" onClick={() => { setAdjustWay(w); setAdjustImeis([]); }} className={cn("min-h-10 rounded-md font-medium", adjustWay === w ? "bg-white shadow dark:bg-night-750" : "text-gray-500 dark:text-zinc-400")}>
                    {w === "out" ? "ဖုန်း ထုတ်မည်" : "ဖုန်း ထည့်မည်"}
                  </button>
                ))}
              </div>
            )}
            <ImeiAdjustFields
              key={`${reasonType}-${adjustWay}-${adjustBranchId}`}
              itemId={adjustTarget.itemId}
              branchId={adjustBranchId}
              direction={direction === "either" ? adjustWay : direction}
              value={adjustImeis}
              onChange={setAdjustImeis}
            />
          </>
        ) : (
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-zinc-300">အသစ် လက်ကျန်</span>
            <div className="flex items-stretch gap-2">
              <button type="button" aria-label="တစ်ခု လျော့မည်" onClick={() => step(-1)}
                className="min-h-12 w-12 shrink-0 rounded-lg border border-gray-300 text-xl font-bold text-gray-700 active:bg-gray-100 dark:border-night-700 dark:text-zinc-200 dark:active:bg-night-800">−</button>
              <input
                aria-label="အသစ် လက်ကျန်"
                value={newQty}
                inputMode="numeric"
                pattern="[0-9]*"
                onChange={(e) => onNewQty(e.target.value.replace(/[^\d]/g, ""))}
                onFocus={(e) => e.target.select()}
                className="min-h-12 w-full min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 text-center text-2xl font-bold tabular-nums text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-night-700 dark:bg-night-800/80 dark:text-zinc-100"
              />
              <button type="button" aria-label="တစ်ခု တိုးမည်" onClick={() => step(1)}
                className="min-h-12 w-12 shrink-0 rounded-lg border border-gray-300 text-xl font-bold text-gray-700 active:bg-gray-100 dark:border-night-700 dark:text-zinc-200 dark:active:bg-night-800">+</button>
            </div>
            {invalid
              ? <p className="mt-1 text-sm text-red-600 dark:text-red-400">အရေအတွက် ထည့်ပါ (၀ နှင့်အထက်)</p>
              : wrongWay
                ? <p className="mt-1 text-sm text-red-600 dark:text-red-400">{direction === "out" ? "ဒီအကြောင်းရင်းနဲ့ လက်ကျန် တိုးလို့ မရပါ" : "ဒီအကြောင်းရင်းနဲ့ လက်ကျန် လျော့လို့ မရပါ"}</p>
                : diff !== 0 && <p className={cn("mt-1 text-sm font-medium tabular-nums", diff > 0 ? "text-green-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>{diffLabel}</p>}
          </div>
        )}

        <Select label="အကြောင်းရင်း" value={reasonOption.value} onChange={(e) => { setReasonValue(e.target.value); setAdjustImeis([]); }}>
          {reasonOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>

        {reasonType === "REPAIR_USE" && (
          <RepairJobPicker
            partName={adjustTarget?.name}
            jobs={canLinkRepairs ? openJobs : []}
            value={repairJobId}
            onChange={(id) => { setRepairJobId(id); setWalkIn(null); }}
            walkIn={walkIn}
            onWalkIn={(w) => { setWalkIn(w); if (w) setRepairJobId(""); }}
          />
        )}

        {showNote ? (
          <Input label="မှတ်ချက် (မထည့်လည်း ရသည်)" value={note} autoFocus onChange={(e) => setNote(e.target.value)} />
        ) : (
          <button type="button" onClick={() => setShowNote(true)} className="min-h-9 text-sm font-medium text-brand-600 dark:text-brand-400">
            မှတ်ချက် ထည့်မည်
          </button>
        )}
      </div>
    </Modal>
  );
}

/** The stock movements of a day or a month: in, out, sold, used in repairs, and each one. */
export function StockMovements() {
  const cur = useCurrency();
  const { hasPerm, featureEnabled, me } = useAuth();
  const repairs = featureEnabled("repair");
  // Seen across every branch, a transfer between branches is one unit out and the same unit
  // in: the shop's stock does not change, so the in and out totals leave it out.
  const wholeShop = Boolean(me?.user.allBranches);
  const seeCost = hasPerm("report.view") || hasPerm("item.manage");
  const [allMovements, setMovements] = useState<Movement[]>([]);
  const [moveType, setMoveType] = useState("ALL");
  // One category (Spare Parts, and every sub-category under it) or everything.
  const [category, setCategory] = useState("ALL");
  const categories = useMemo(() => categoryChoices(allMovements.map((m) => m.item)), [allMovements]);
  const movements = useMemo(() => allMovements.filter((m) => inCategoryChoice(m.item, category)), [allMovements, category]);
  // Movements are looked at a day or a month at a time.
  const [periodKind, setPeriodKind] = useState<"day" | "month">("day");
  const [period, setPeriod] = useState(today);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(() => {
    api<Movement[]>(`/api/v1/stock?movements=1&${period.length === 7 ? "month" : "date"}=${period}`)
      .then((rows) => { setMovements(rows); setLoadError(""); })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load movements"));
  }, [period]);
  useEffect(load, [load]);

  // The cards over the movement list: what came in, what went out, and the two outs a
  // phone shop watches, sales and parts used in repairs.
  const totals = useMemo(() => {
    let stockIn = 0, stockOut = 0, sold = 0, repair = 0, damaged = 0, inValue = 0n, outValue = 0n;
    for (const m of movements) {
      if (wholeShop && (m.type === "TRANSFER_IN" || m.type === "TRANSFER_OUT")) continue;
      if (m.quantity > 0) { stockIn += m.quantity; inValue += costOf(m); } else { stockOut -= m.quantity; outValue += costOf(m); }
      if (m.type === "SALE") sold -= m.quantity;
      if (m.type === "SALE_RETURN") sold -= m.quantity;
      if (m.type === "REPAIR_USE") repair -= m.quantity;
      if (m.type === "DAMAGE") damaged -= m.quantity;
    }
    return { stockIn, stockOut, sold, repair, damaged, inValue, outValue };
  }, [movements, wholeShop]);

  // A month, day by day: how many came in and went out, and what they are worth at cost.
  const byDay = useMemo(() => {
    const days = new Map<string, { stockIn: number; stockOut: number; inValue: bigint; outValue: bigint }>();
    for (const m of movements) {
      if (wholeShop && (m.type === "TRANSFER_IN" || m.type === "TRANSFER_OUT")) continue;
      const d = shopDay(m.createdAt);
      const row = days.get(d) ?? { stockIn: 0, stockOut: 0, inValue: 0n, outValue: 0n };
      if (m.quantity > 0) { row.stockIn += m.quantity; row.inValue += costOf(m); } else { row.stockOut -= m.quantity; row.outValue += costOf(m); }
      days.set(d, row);
    }
    return [...days].sort(([a], [b]) => b.localeCompare(a));
  }, [movements, wholeShop]);
  const [showDays, setShowDays] = useState(true);

  function choosePeriodKind(kind: "day" | "month") {
    setPeriodKind(kind);
    setMoveType("ALL");
    setPeriod(kind === "month" ? today().slice(0, 7) : today());
  }
  const movementsShown = movements.filter((m) => moveType === "ALL" || m.type === moveType);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-lg bg-gray-100 p-1 text-sm dark:bg-night-800">
          {(["day", "month"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => choosePeriodKind(k)}
              className={cn("rounded-md px-3 py-1 font-medium", periodKind === k ? "bg-brand-600 text-white shadow" : "text-gray-500 dark:text-zinc-400")}
            >
              {k === "day" ? "Day" : "Month"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-label="Previous" onClick={() => { setMoveType("ALL"); setPeriod(shiftPeriod(period, -1)); }}><ChevronLeft size={16} /></Button>
          <input
            type={periodKind === "month" ? "month" : "date"}
            value={period}
            max={periodKind === "month" ? today().slice(0, 7) : today()}
            onChange={(e) => { if (e.target.value) { setMoveType("ALL"); setPeriod(e.target.value); } }}
            className="min-h-10 rounded-lg border border-gray-300 bg-white px-2 text-sm dark:border-night-700 dark:bg-night-800"
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label="Next"
            disabled={period >= (periodKind === "month" ? today().slice(0, 7) : today())}
            onClick={() => { setMoveType("ALL"); setPeriod(shiftPeriod(period, 1)); }}
          >
            <ChevronRight size={16} />
          </Button>
          {period !== (periodKind === "month" ? today().slice(0, 7) : today()) && (
            <Button size="sm" variant="secondary" onClick={() => choosePeriodKind(periodKind)}>{periodKind === "month" ? "This month" : "Today"}</Button>
          )}
        </div>
        {(categories.length > 0 || category !== "ALL") && (
          <select
            aria-label="Category"
            value={category}
            onChange={(e) => { setCategory(e.target.value); setMoveType("ALL"); }}
            className="min-h-10 rounded-lg border border-gray-300 bg-white px-2 text-sm dark:border-night-700 dark:bg-night-800"
          >
            <option value="ALL">All categories</option>
            {category !== "ALL" && !categories.includes(category) && <option value={category}>{category}</option>}
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Stock in" value={`+${totals.stockIn.toLocaleString()}`} tone="green"
          sub={seeCost ? fmtMoney(totals.inValue.toString(), cur) : undefined} />
        <StatCard label="Stock out" value={`−${totals.stockOut.toLocaleString()}`} tone="red"
          sub={seeCost ? fmtMoney(totals.outValue.toString(), cur) : undefined} />
        <StatCard label="Sold" value={totals.sold.toLocaleString()} />
        <StatCard label={repairs ? "Used in repairs" : "Damaged"}
          value={(repairs ? totals.repair : totals.damaged).toLocaleString()} tone="amber" />
      </div>

      {loadError ? <Card><Empty message={loadError} /></Card> : movements.length === 0 ? <Card><Empty message={periodKind === "month" ? "No movements this month" : "No movements on this day"} /></Card> : <>
      {periodKind === "month" && (
        <Card className="space-y-2 p-0">
          <button type="button" onClick={() => setShowDays(!showDays)} className="flex w-full items-center justify-between px-4 pt-3 text-sm font-medium">
            <span>{"Day by day"}</span>
            <span className="text-xs text-brand-600 dark:text-brand-400">{showDays ? "Hide" : "Show"}</span>
          </button>
          {showDays && (
            <Table headers={seeCost ? ["Day", "In", "Out", "In value", "Out value"] : ["Day", "In", "Out"]} rightAlign={seeCost ? [1, 2, 3, 4] : [1, 2]}>
              {byDay.map(([d, r]) => (
                <tr key={d}>
                  <td className="px-3 py-2 text-sm tabular-nums">{d}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-green-600 dark:text-emerald-400">{r.stockIn ? `+${r.stockIn.toLocaleString()}` : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-red-600 dark:text-red-400">{r.stockOut ? `−${r.stockOut.toLocaleString()}` : "—"}</td>
                  {seeCost && <td className="px-3 py-2 text-right tabular-nums">{r.inValue ? fmtMoney(r.inValue.toString(), cur) : "—"}</td>}
                  {seeCost && <td className="px-3 py-2 text-right tabular-nums">{r.outValue ? fmtMoney(r.outValue.toString(), cur) : "—"}</td>}
                </tr>
              ))}
            </Table>
          )}
          {seeCost && <p className="px-4 pb-3 text-xs text-gray-500 dark:text-zinc-400">{"Purchases are valued at the price paid; everything else at the item’s cost price now."}</p>}
        </Card>
      )}
      {/* Filter by what happened: every part used in repairs, everything damaged… */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {["ALL", ...[...new Set(movements.map((m) => m.type))]].map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setMoveType(t)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium",
              moveType === t
                ? "border-brand-600 bg-brand-600 text-white"
                : "border-gray-200 bg-white text-gray-700 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200"
            )}
          >
            {t === "ALL" ? "All" : MOVEMENT_LABELS[t] ?? t.replace(/_/g, " ")}
            <span className={cn("rounded-full px-1.5 text-xs", moveType === t ? "bg-white/20" : "bg-gray-100 dark:bg-night-800")}>
              {t === "ALL" ? movements.length : movements.filter((m) => m.type === t).length}
            </span>
          </button>
        ))}
      </div>
      <Paginated rows={movementsShown} resetKey={[moveType, period, category]}>{(pageRows) => (
      <Table headers={seeCost ? ["Date", "Item", "Type", "Qty", "Bought at", "After", "Notes"] : ["Date", "Item", "Type", "Qty", "After", "Notes"]} rightAlign={seeCost ? [3, 4, 5] : [3, 4]}>
        {pageRows.map((m) => (
          <tr key={m.id}>
            <td className="px-3 py-2 text-xs text-gray-500 dark:text-zinc-400">{fmtDateTime(m.createdAt)}</td>
            <td className="px-3 py-2">{m.item.name}</td>
            <td className="px-3 py-2 text-xs">{MOVEMENT_LABELS[m.type] ?? m.type.replace(/_/g, " ")}</td>
            <td className={cn("px-3 py-2 text-right font-medium tabular-nums", m.quantity > 0 ? "text-green-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>
              {m.quantity > 0 ? "+" : ""}{m.quantity}
            </td>
            {seeCost && (
              <td className="px-3 py-2 text-right tabular-nums">
                {m.bought ? <>
                  <div className="font-medium">{fmtMoney(m.bought.unitCost, cur)}</div>
                  <div className="text-xs text-gray-500 dark:text-zinc-400">{m.bought.txnNo}{m.bought.supplier ? ` · ${m.bought.supplier}` : ""}</div>
                </> : <span className="text-gray-400 dark:text-zinc-500">—</span>}
              </td>
            )}
            <td className="px-3 py-2 text-right tabular-nums">{m.qtyAfter}</td>
            <td className="px-3 py-2 text-xs text-gray-500 dark:text-zinc-400">{m.notes ?? ""}</td>
          </tr>
        ))}
      </Table>
      )}</Paginated>
      </>}
    </div>
  );
}
