import { z } from "zod";
import { parseCsv, rowsToCsv } from "./csv";
import { toMinor } from "./money";
import { pawnMonthlyInterest, type PawnTerms } from "./pawnTerms";
import { readDate } from "./productCsv";

export const PAWN_IMPORT_LIMIT = 500_000;
export const PAWN_IMPORT_ROWS = 500;
export const PAWN_IMPORT_FILENAME = "pawn-opening-balances.csv";

const required = ["reference", "customer_name", "item", "intake_date", "due_date", "market_value", "principal"] as const;
const columns = [...required, "customer_phone", "serial", "condition", "capitalized_interest", "interest_paid_this_term",
  "interest_paid_total", "prepaid_interest", "renewed_from", "monthly_rate_percent", "early_rate_percent", "early_days"] as const;
const example = ["EXAMPLE-001", "Example customer", "Example phone", "2026-11-14", "2026-12-14", "180000", "120000",
  "", "", "Screen scratched", "0", "4000", "4000", "0", "", "10", "5", "15"];

export const pawnImportTemplate = () => rowsToCsv([[...columns], example]);

const money = z.string().refine((value) => !value || (
  /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)
  && /^\d{1,13}(?:\.\d{1,2})?$/.test(value.replace(/,/g, ""))
), "Enter a valid amount");
const positiveMoney = money.refine((value) => value !== "" && Number(value.replace(/,/g, "")) > 0, "Enter an amount greater than zero");
const nullableDate = z.string().transform(readDate);
const validDate = z.string().transform((value, ctx) => {
  const date = readDate(value);
  if (date) return date;
  ctx.addIssue({ code: "custom", message: "Use a valid date with a four-digit year" });
  return z.NEVER;
});
const rate = z.string().refine((value) => !value || (/^\d{1,3}(?:\.\d{1,2})?$/.test(value) && Number(value) <= 100), "Enter a rate from 0 to 100");

const input = z.object({
  reference: z.string().min(1, "Give each pawn a unique reference").max(60).regex(/^[^\u0000-\u001F\u007F]+$/),
  customer_name: z.string().min(1, "Enter the customer name").max(120),
  item: z.string().min(1, "Enter the pawn item").max(140),
  intake_date: validDate,
  due_date: validDate,
  market_value: positiveMoney,
  principal: positiveMoney,
  customer_phone: z.string().max(40),
  serial: z.string().max(80),
  condition: z.string().max(1500),
  capitalized_interest: money,
  interest_paid_this_term: money,
  interest_paid_total: money,
  prepaid_interest: money,
  renewed_from: nullableDate,
  monthly_rate_percent: rate,
  early_rate_percent: rate,
  early_days: z.string().refine((value) => !value || (/^\d{1,3}$/.test(value) && Number(value) <= 365), "Enter 0 to 365 days"),
});

interface PawnOpeningBalance {
  txnNo: string;
  customerName: string;
  customerPhone: string | null;
  itemName: string;
  serial: string | null;
  condition: string;
  date: string;
  dueDate: string;
  renewedFrom: string | null;
  marketValue: bigint;
  principal: bigint;
  capitalizedInterest: bigint;
  periodInterestPaid: bigint;
  interestPaid: bigint;
  interestCredit: bigint;
  earlyRateBps: number;
  monthlyRateBps: number;
  earlyDays: number;
}

export interface PawnImportError { row: number; field?: string; reason: string }

/** Stock transfers use the same opening-balance rules as CSV imports. */
export function parseStockPawnOpening(fields: Partial<Record<(typeof columns)[number], string>>, terms: PawnTerms, today: string) {
  return parsePawnOpenings(rowsToCsv([[...columns], columns.map((column) => fields[column] ?? "")]), terms, today);
}

export function parsePawnOpenings(csv: string, terms: PawnTerms, today: string) {
  const rows: { row: number; data: PawnOpeningBalance }[] = [];
  const errors: PawnImportError[] = [];
  let records: string[][];
  try {
    records = parseCsv(csv.replace(/^\uFEFF/, ""), true);
  } catch {
    return { rows, errors: [{ row: 1, reason: "Invalid CSV quoting" }] };
  }
  const start = records.findIndex((record) => record.some((value) => value.trim()));
  const headers = records[start]?.map((value) => value.trim().toLowerCase()) ?? [];
  if (new Set(headers).size !== headers.length || headers.some((heading) => !columns.some((column) => column === heading))) {
    return { rows, errors: [{ row: start + 1, reason: "Use the column names from the pawn CSV template" }] };
  }
  const missing = required.filter((field) => !headers.includes(field));
  if (missing.length > 0) {
    return { rows, errors: missing.map((field) => ({ row: Math.max(1, start + 1), field, reason: "Missing column" })) };
  }
  const filled = records.slice(start + 1).filter((record) => record.some((value) => value.trim())).length;
  if (filled === 0 || filled > PAWN_IMPORT_ROWS) {
    return { rows, errors: [{ row: start + 1, reason: "Enter 1 to 500 pawn rows per file" }] };
  }

  const references = new Set<string>();
  const amount = (value: string) => value ? toMinor(value) : 0n;
  for (let index = start + 1; index < records.length; index++) {
    const record = records[index];
    if (!record.some((value) => value.trim())) continue;
    const row = index + 1;
    if (record.length > headers.length && record.slice(headers.length).some((value) => value.trim())) {
      errors.push({ row, reason: "Too many cells for the CSV headings" });
      continue;
    }
    const inputRow = Object.fromEntries(columns.map((key) => [key, record[headers.indexOf(key)]?.trim() ?? ""]));
    const parsed = input.safeParse(inputRow);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) errors.push({ row, field: String(issue.path[0]), reason: issue.message });
      continue;
    }
    const data = parsed.data;
    if (data.reference === example[0] && data.customer_name === example[1]) {
      errors.push({ row, field: "reference", reason: "Replace the example with your own pawn record" });
      continue;
    }
    const txnNo = `IMP-${data.reference.normalize("NFC").toUpperCase()}`;
    if (references.has(txnNo)) {
      errors.push({ row, field: "reference", reason: "Duplicate reference in this file" });
      continue;
    }
    references.add(txnNo);
    if (data.intake_date > today || data.due_date < data.intake_date) {
      errors.push({ row, field: "due_date", reason: "Check the intake and redemption dates" });
      continue;
    }
    if (data.renewed_from === null || (data.renewed_from && (
      data.renewed_from < data.intake_date || data.renewed_from > today || data.renewed_from >= data.due_date
    ))) {
      errors.push({ row, field: "renewed_from", reason: "Check the previous renewal deadline" });
      continue;
    }
    const principal = amount(data.principal);
    const capitalizedInterest = amount(data.capitalized_interest);
    const periodInterestPaid = amount(data.interest_paid_this_term);
    const interestPaid = data.interest_paid_total ? amount(data.interest_paid_total) : periodInterestPaid;
    const interestCredit = amount(data.prepaid_interest);
    const monthlyRateBps = data.monthly_rate_percent ? Number(toMinor(data.monthly_rate_percent)) : terms.monthlyRateBps;
    const earlyRateBps = data.early_rate_percent ? Number(toMinor(data.early_rate_percent)) : terms.earlyRateBps;
    const earlyDays = data.early_days ? Number(data.early_days) : terms.earlyDays;
    const scheduledInterest = pawnMonthlyInterest(principal + capitalizedInterest, monthlyRateBps);
    if (earlyRateBps > monthlyRateBps) {
      errors.push({ row, field: "early_rate_percent", reason: "Early interest cannot exceed monthly interest" });
      continue;
    }
    if (periodInterestPaid > scheduledInterest || interestPaid < periodInterestPaid || (interestCredit > 0n && periodInterestPaid < scheduledInterest)) {
      errors.push({ row, field: "interest_paid_this_term", reason: "Check the paid and prepaid interest amounts" });
      continue;
    }
    rows.push({ row, data: {
      txnNo, customerName: data.customer_name, customerPhone: data.customer_phone || null,
      itemName: data.item, serial: data.serial.toUpperCase() || null, condition: data.condition,
      date: data.intake_date, dueDate: data.due_date, renewedFrom: data.renewed_from || null,
      marketValue: amount(data.market_value), principal, capitalizedInterest, periodInterestPaid,
      interestPaid, interestCredit, earlyRateBps, monthlyRateBps, earlyDays,
    } });
  }
  return { rows, errors };
}
