import { PARTNER_REPAIR_PAYMENT } from "@/lib/partnerWorkspace";
import { businessDateOf } from "@/lib/dates";
import { isOffDayDate } from "@/lib/offDays";
import type { RepairMoney } from "@/lib/repairFlow";

interface DatedRecord {
  date: string;
  status?: string;
  deletedAt?: Date | null;
}
interface TimedTrade {
  createdAt: Date;
  kind: string;
  voidedAt?: Date | null;
}
interface RepairEvent {
  receivedAt?: Date;
  deliveredAt?: Date | null;
  status?: string;
  deletedAt?: Date | null;
}
interface RepairLedgerActivity {
  createdAt: Date;
  refType: string;
  amount: bigint;
}

export interface ReportActivityFacts {
  sales?: DatedRecord[];
  entries?: DatedRecord[];
  purchases?: DatedRecord[];
  /** Debt payments are supplied only after their live, tenant-scoped parent is checked. */
  debtPayments?: DatedRecord[];
  billers?: TimedTrade[];
  moneyServices?: TimedTrade[];
  repairJobs?: RepairEvent[];
  ledger?: RepairLedgerActivity[];
}

/** Business records, not login/setup/stock-count timestamps or every wallet movement.
 *  In record-only mode repair job fields do not establish financial report activity;
 *  genuine historical repair payments/refunds still do, even after a mode change.
 *  Never infer activity from net totals: a valid trade can have no fee or zero profit. */
export function reportActivityDays(
  facts: ReportActivityFacts,
  options: { from: string; to: string; timeZone?: string; repairMoney: RepairMoney },
): Set<string> {
  const out = new Set<string>();
  const addDate = (date: string) => {
    if (isOffDayDate(date) && date >= options.from && date <= options.to) out.add(date);
  };
  const addTime = (at: Date | null | undefined) => {
    if (at && !Number.isNaN(at.getTime())) addDate(businessDateOf(at, options.timeZone));
  };
  const live = (record: { deletedAt?: Date | null; status?: string }) =>
    !record.deletedAt && (!record.status || record.status === "COMPLETED");
  for (const record of [...facts.sales ?? [], ...facts.entries ?? [], ...facts.purchases ?? [], ...facts.debtPayments ?? []]) {
    // The date is already the shop's calendar date. Do not timezone-convert it again.
    if (live(record)) addDate(record.date);
  }
  for (const trade of facts.billers ?? []) {
    if (!trade.voidedAt && ["TOPUP", "SALE"].includes(trade.kind)) addTime(trade.createdAt);
  }
  for (const trade of facts.moneyServices ?? []) {
    if (!trade.voidedAt && ["TRANSFER", "CASHOUT"].includes(trade.kind)) addTime(trade.createdAt);
  }
  // Other wallet references are represented by their dated source record, or are admin
  // movements (OPENING, ADJUSTMENT, internal TRANSFER, REVERSAL), not operating activity.
  for (const entry of facts.ledger ?? []) {
    if (entry.amount > 0n && ["REPAIR_DEPOSIT", "REPAIR_PAYMENT", PARTNER_REPAIR_PAYMENT].includes(entry.refType)) addTime(entry.createdAt);
  }
  if (options.repairMoney === "job") {
    for (const job of facts.repairJobs ?? []) {
      if (!job.deletedAt && job.status !== "CANCELLED") {
        addTime(job.receivedAt);
        addTime(job.deliveredAt);
      }
    }
  }
  return out;
}
