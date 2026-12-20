import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, dateRangeUtc, isValidBusinessDate, isValidMonth, todayBusinessDate } from "@/lib/dates";
import { inShopZone } from "@/lib/shopZone";
import {
  MAX_LIST,
  McpToolError,
  resolveBranchId,
  type McpContext,
  type McpToolDef,
} from "./types";
import { assertNoAliasConflict, validateBranchArg } from "./readTools";

/**
 * Extra read-only MCP tools for app areas the original registry did not cover:
 * pawns, money service, daily close, stock counts, part orders, staff
 * attendance/payroll aggregates, stock transfers and trade-ins. (Print jobs
 * are deliberately not exposed: they carry whole receipt HTML and are
 * cleared after a day.)
 *
 * Same rules as readTools.ts: every query is scoped to ctx.businessId and to
 * the token's branches when it has any; money is returned in currency units;
 * list tools paginate with limit/offset and report total/hasMore/nextOffset.
 * Payroll and attendance return aggregates/counts only — never national ID,
 * date of birth, pay account or an individual's salary.
 */

// ---------- helpers ----------

/** Minor units -> currency units as a number (150025n -> 1500.25). */
const m = (v: bigint | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v) / 100;
const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;

type BranchFilter = { branchId?: string | { in: string[] } };

/** Branch where-clause for a required branchId column, honouring token scope. */
function branchFilter(ctx: McpContext, requested?: string | null): BranchFilter {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) return { branchId: resolved };
  if (ctx.branchIds.length) return { branchId: { in: [...ctx.branchIds] } };
  return {};
}

/** Branch where-clause for a nullable branchId column: rows with no branch
 *  belong to the whole business, so a branch-limited token still sees them
 *  (the same rule contacts use). */
function nullableBranchFilter(ctx: McpContext, requested?: string | null) {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) return { OR: [{ branchId: resolved }, { branchId: null }] };
  if (ctx.branchIds.length)
    return { OR: [{ branchId: { in: [...ctx.branchIds] } }, { branchId: null }] };
  return {};
}

/** Run with the shop's timezone active, so "today" and day ranges are the shop's. */
const zoned = <T>(ctx: McpContext, fn: () => Promise<T>): Promise<T> =>
  inShopZone(ctx.businessId, fn);

const limitArg = z.number().int().min(1).max(MAX_LIST).default(50);
const offsetArg = z.number().int().min(0).max(100_000).default(0);
const branchArg = z.string().min(1).max(100).optional();
const searchArg = z.string().trim().min(1).max(200).optional();
const dateArg = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine(isValidBusinessDate, "Not a real calendar date")
  .optional();

/** Fill in a default date range (last `days` days ending today) and validate order. */
function dateRange(from: string | undefined, to: string | undefined, days = 30) {
  const end = to ?? todayBusinessDate();
  const start = from ?? addDays(end, -(days - 1));
  if (start > end) throw new McpToolError("from must not be after to");
  return { from: start, to: end };
}

const contains = (q: string) => ({ contains: q, mode: "insensitive" as const });

/** Pagination metadata shared by every list result here. */
export function pageMeta(total: number, offset: number, returned: number) {
  const hasMore = offset + returned < total;
  return { total, offset, hasMore, nextOffset: hasMore ? offset + returned : null };
}

// JSON Schema fragments matching the zod args above.
const jStr = (description: string) => ({ type: "string", description });
const jBool = (description: string) => ({ type: "boolean", description });
const jLimit = {
  type: "integer",
  minimum: 1,
  maximum: MAX_LIST,
  default: 50,
  description: `Maximum rows to return (default 50, max ${MAX_LIST})`,
};
const jOffset = {
  type: "integer",
  minimum: 0,
  default: 0,
  description: "Rows to skip; pass the previous result's nextOffset to page through",
};
const jBranch = jStr("Branch id to limit to (must exist in this shop and be within this token's branches; otherwise BRANCH_NOT_FOUND / BRANCH_FORBIDDEN)");
const jDate = (description: string) => ({
  type: "string",
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  description,
});
const jObj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

/** Output schema for a paginated list result: page metadata + the rows array. */
function listOutput(rowsKey: string, rowProperties: Record<string, unknown> = {}) {
  return {
    type: "object",
    properties: {
      total: { type: "integer", description: "Total matching rows across all pages" },
      offset: { type: "integer" },
      limit: { type: "integer" },
      hasMore: { type: "boolean" },
      nextOffset: { type: ["integer", "null"], description: "Pass as offset for the next page" },
      [rowsKey]: {
        type: "array",
        items: { type: "object", properties: rowProperties, additionalProperties: true },
      },
    },
    additionalProperties: true,
  };
}

const num = { type: ["number", "null"] };
const str = { type: ["string", "null"] };

function tool<S extends z.ZodType>(def: {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  schema: S;
  run: (ctx: McpContext, args: z.infer<S>) => Promise<unknown>;
}): McpToolDef {
  const { run, ...rest } = def;
  return {
    ...rest,
    scope: "read",
    // Read-only and safe to retry (server maps this to idempotentHint).
    idempotent: true,
    run: async (ctx: McpContext, args: z.infer<S>) => {
      const a = (args ?? {}) as Record<string, unknown>;
      assertNoAliasConflict(a);
      // Same branch validation as readTools: BRANCH_NOT_FOUND for a
      // malformed/unknown branchId, BRANCH_FORBIDDEN outside token scope.
      if (typeof a.branchId === "string") await validateBranchArg(ctx, a.branchId);
      return run(ctx, args);
    },
  } as McpToolDef;
}

async function branchNames(businessId: string): Promise<Map<string, string>> {
  const rows = await prisma.branch.findMany({
    where: { businessId },
    select: { id: true, name: true },
  });
  return new Map(rows.map((b) => [b.id, b.name]));
}

// ---------- pawns ----------

const listPawns = tool({
  name: "list_pawns",
  title: "List pawns",
  description:
    "Pawn tickets, newest first: customer, item, principal, market value, interest rates, due date and status (ACTIVE, REDEEMED, FORFEITED). Filter by status, overdue_only (active and past due), search or branch. Money in currency units; rates in basis points (1000 = 10%).",
  inputSchema: jObj({
    status: { type: "string", enum: ["ACTIVE", "REDEEMED", "FORFEITED"] },
    overdue_only: jBool("Only ACTIVE pawns whose due date has passed (default false)"),
    search: jStr("Match ticket number, customer name/phone, item name or serial"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("pawns", {
    id: { type: "string" }, txnNo: { type: "string" }, status: { type: "string" },
    customerName: { type: "string" }, itemName: { type: "string" },
    principal: num, marketValue: num, date: { type: "string" }, dueDate: { type: "string" },
  }),
  schema: z.strictObject({
    status: z.enum(["ACTIVE", "REDEEMED", "FORFEITED"]).optional(),
    overdue_only: z.boolean().default(false),
    search: searchArg,
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const where = {
        businessId: ctx.businessId,
        ...branchFilter(ctx, args.branchId),
        ...(args.status ? { status: args.status } : {}),
        ...(args.overdue_only
          ? { status: "ACTIVE", dueDate: { lt: todayBusinessDate() } }
          : {}),
        ...(args.search
          ? {
              OR: [
                { txnNo: contains(args.search) },
                { customerName: contains(args.search) },
                { customerPhone: contains(args.search) },
                { itemName: contains(args.search) },
                { serial: contains(args.search) },
              ],
            }
          : {}),
      };
      const [total, agg, rows, branches] = await Promise.all([
        prisma.pawn.count({ where }),
        prisma.pawn.aggregate({ where, _sum: { principal: true, marketValue: true } }),
        prisma.pawn.findMany({
          where,
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          skip: args.offset,
          take: args.limit,
        }),
        branchNames(ctx.businessId),
      ]);
      return {
        ...pageMeta(total, args.offset, rows.length),
        limit: args.limit,
        principalTotal: m(agg._sum.principal ?? 0n),
        marketValueTotal: m(agg._sum.marketValue ?? 0n),
        pawns: rows.map((p) => ({
          id: p.id,
          txnNo: p.txnNo,
          status: p.status,
          branchId: p.branchId,
          branch: branches.get(p.branchId) ?? null,
          customerName: p.customerName,
          customerPhone: p.customerPhone,
          itemName: p.itemName,
          serial: p.serial,
          condition: p.condition,
          currency: p.currency,
          marketValue: m(p.marketValue),
          principal: m(p.principal),
          date: p.date,
          dueDate: p.dueDate,
          graceUntil: p.graceUntil,
          earlyRateBps: p.earlyRateBps,
          monthlyRateBps: p.monthlyRateBps,
          earlyDays: p.earlyDays,
          termDays: p.termDays,
          closedDate: p.closedDate,
          interestPaid: m(p.interestPaid),
          capitalizedInterest: m(p.capitalizedInterest),
          interestCredit: m(p.interestCredit),
          renewedFrom: p.renewedFrom,
        })),
      };
    }),
});

// ---------- money service ----------

const moneyServiceSummary = tool({
  name: "money_service_summary",
  title: "Money service summary",
  description:
    "Money-transfer / cash-out service (KBZPay, Wave agent work) for a date range (default last 30 days): counts, amounts and fees by kind (TRANSFER, CASHOUT), voided rows excluded, plus the transactions themselves, newest first, paginated. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    kind: { type: "string", enum: ["TRANSFER", "CASHOUT"] },
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("transactions", {
    id: { type: "string" }, txnNo: { type: "string" }, kind: { type: "string" },
    amount: num, fee: num, customerName: str,
  }),
  schema: z.strictObject({
    from: dateArg,
    to: dateArg,
    kind: z.enum(["TRANSFER", "CASHOUT"]).optional(),
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const where = {
        businessId: ctx.businessId,
        voidedAt: null,
        createdAt: { gte: dateRangeUtc(from).gte, lt: dateRangeUtc(to).lt },
        ...(args.kind ? { kind: args.kind } : {}),
        ...nullableBranchFilter(ctx, args.branchId),
      };
      const [total, grouped, rows, branches] = await Promise.all([
        prisma.moneyService.count({ where }),
        prisma.moneyService.groupBy({
          by: ["kind"],
          where,
          _count: true,
          _sum: { amount: true, fee: true },
        }),
        prisma.moneyService.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: args.offset,
          take: args.limit,
        }),
        branchNames(ctx.businessId),
      ]);
      const walletIds = [
        ...new Set(rows.flatMap((r) => [r.accountWalletId, r.cashWalletId])),
      ];
      const wallets = walletIds.length
        ? await prisma.wallet.findMany({
            where: { businessId: ctx.businessId, id: { in: walletIds } },
            select: { id: true, name: true },
          })
        : [];
      const walletName = new Map(wallets.map((w) => [w.id, w.name]));
      const byKind = grouped.map((g) => ({
        kind: g.kind,
        count: g._count,
        amount: m(g._sum.amount ?? 0n),
        fees: m(g._sum.fee ?? 0n),
      }));
      return {
        from,
        to,
        ...pageMeta(total, args.offset, rows.length),
        limit: args.limit,
        byKind,
        totalAmount: byKind.reduce((a, k) => a + (k.amount ?? 0), 0),
        totalFees: byKind.reduce((a, k) => a + (k.fees ?? 0), 0),
        transactions: rows.map((r) => ({
          id: r.id,
          txnNo: r.txnNo,
          kind: r.kind,
          branchId: r.branchId,
          branch: r.branchId ? branches.get(r.branchId) ?? null : null,
          amount: m(r.amount),
          fee: m(r.fee),
          accountWallet: walletName.get(r.accountWalletId) ?? null,
          cashWallet: walletName.get(r.cashWalletId) ?? null,
          customerName: r.customerName,
          customerPhone: r.customerPhone,
          note: r.note,
          createdAt: iso(r.createdAt),
        })),
      };
    }),
});

// ---------- daily close ----------

const dailyCloseStatus = tool({
  name: "daily_close_status",
  title: "Daily close status",
  description:
    "Daily-close state for a date (default today), one row per branch in this token's scope: OPEN, SUBMITTED, APPROVED, CLOSED or REOPENED, or NOT_STARTED when the branch has no close record for that date yet. Includes the stored totals snapshot when a close exists.",
  inputSchema: jObj({
    date: jDate("Business date YYYY-MM-DD (default today)"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("branches", {
    branchId: { type: "string" }, branch: { type: "string" },
    date: { type: "string" }, status: { type: "string" },
  }),
  schema: z.strictObject({
    date: dateArg,
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const date = args.date ?? todayBusinessDate();
      const resolved = resolveBranchId(ctx, args.branchId);
      const branchWhere = {
        businessId: ctx.businessId,
        active: true,
        ...(resolved
          ? { id: resolved }
          : ctx.branchIds.length
            ? { id: { in: [...ctx.branchIds] } }
            : {}),
      };
      const branches = await prisma.branch.findMany({
        where: branchWhere,
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      });
      const closes = branches.length
        ? await prisma.dailyClose.findMany({
            where: {
              businessId: ctx.businessId,
              date,
              branchId: { in: branches.map((b) => b.id) },
            },
          })
        : [];
      const byBranch = new Map(closes.map((c) => [c.branchId, c]));
      const all = branches.map((b) => {
        const c = byBranch.get(b.id);
        let summary: unknown = null;
        if (c) {
          try {
            summary = JSON.parse(c.summary) as unknown;
          } catch {
            summary = null;
          }
        }
        return {
          branchId: b.id,
          branch: b.name,
          date,
          status: c?.status ?? "NOT_STARTED",
          closeId: c?.id ?? null,
          summary,
          countedNotes: c?.countedNotes ?? null,
          closedAt: iso(c?.closedAt),
          reopenedAt: iso(c?.reopenedAt),
          reopenReason: c?.reopenReason ?? null,
          updatedAt: iso(c?.updatedAt),
        };
      });
      const page = all.slice(args.offset, args.offset + args.limit);
      return {
        date,
        ...pageMeta(all.length, args.offset, page.length),
        limit: args.limit,
        branches: page,
      };
    }),
});

// ---------- stock counts ----------

const listStockCounts = tool({
  name: "list_stock_counts",
  title: "List stock counts",
  description:
    "Stock counts (stocktakes), newest first: branch, category scope, status (OPEN, COMPLETED, CANCELLED), how many lines there are and how many have been counted. Filter by status or branch.",
  inputSchema: jObj({
    status: { type: "string", enum: ["OPEN", "COMPLETED", "CANCELLED"] },
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("stockCounts", {
    id: { type: "string" }, txnNo: { type: "string" }, status: { type: "string" },
    lineCount: { type: "integer" }, countedLineCount: { type: "integer" },
  }),
  schema: z.strictObject({
    status: z.enum(["OPEN", "COMPLETED", "CANCELLED"]).optional(),
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      ...branchFilter(ctx, args.branchId),
      ...(args.status ? { status: args.status } : {}),
    };
    const [total, rows, branches] = await Promise.all([
      prisma.stockCount.count({ where }),
      prisma.stockCount.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: args.offset,
        take: args.limit,
        select: {
          id: true, txnNo: true, branchId: true, categoryId: true, categoryName: true,
          status: true, notes: true, createdAt: true, completedAt: true,
          _count: { select: { lines: true } },
          lines: {
            where: { countedQty: { not: null } },
            select: { id: true },
          },
        },
      }),
      branchNames(ctx.businessId),
    ]);
    return {
      ...pageMeta(total, args.offset, rows.length),
      limit: args.limit,
      stockCounts: rows.map((r) => ({
        id: r.id,
        txnNo: r.txnNo,
        branchId: r.branchId,
        branch: branches.get(r.branchId) ?? null,
        categoryId: r.categoryId,
        category: r.categoryName,
        status: r.status,
        notes: r.notes,
        lineCount: r._count.lines,
        countedLineCount: r.lines.length,
        createdAt: iso(r.createdAt),
        completedAt: iso(r.completedAt),
      })),
    };
  },
});

// ---------- part orders ----------

const listPartOrders = tool({
  name: "list_part_orders",
  title: "List part orders",
  description:
    "Spare-part orders for customers, newest first: item, quantity, quoted unit price, customer, deposit, supplier and status (TODO, ORDERED, RECEIVED). Part orders are business-wide (no branch). Money in currency units.",
  inputSchema: jObj({
    status: { type: "string", enum: ["TODO", "ORDERED", "RECEIVED"] },
    search: jStr("Match item, customer name/phone, supplier or note"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("partOrders", {
    id: { type: "string" }, item: { type: "string" }, status: { type: "string" },
    quantity: { type: "integer" }, unitPrice: num, deposit: num,
  }),
  schema: z.strictObject({
    status: z.enum(["TODO", "ORDERED", "RECEIVED"]).optional(),
    search: searchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      ...(args.status ? { status: args.status } : {}),
      ...(args.search
        ? {
            OR: [
              { item: contains(args.search) },
              { customerName: contains(args.search) },
              { customerPhone: contains(args.search) },
              { supplier: contains(args.search) },
              { note: contains(args.search) },
            ],
          }
        : {}),
    };
    const [total, agg, rows] = await Promise.all([
      prisma.partOrder.count({ where }),
      prisma.partOrder.aggregate({ where, _sum: { deposit: true } }),
      prisma.partOrder.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: args.offset,
        take: args.limit,
      }),
    ]);
    return {
      ...pageMeta(total, args.offset, rows.length),
      limit: args.limit,
      depositTotal: m(agg._sum.deposit ?? 0n),
      partOrders: rows.map((r) => ({
        id: r.id,
        item: r.item,
        quantity: r.quantity,
        unitPrice: m(r.price),
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        deposit: m(r.deposit),
        note: r.note,
        status: r.status,
        supplier: r.supplier,
        orderedAt: iso(r.orderedAt),
        createdAt: iso(r.createdAt),
        updatedAt: iso(r.updatedAt),
      })),
    };
  },
});

// ---------- attendance ----------

const attendanceSummary = tool({
  name: "attendance_summary",
  title: "Attendance summary",
  description:
    "Staff attendance counts for a date range (default last 30 days): totals by status (PRESENT, ABSENT, HALF, LEAVE) and per-staff day counts (names and counts only), paginated. Attendance is business-wide (no branch).",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("byStaff", {
    staffId: { type: "string" }, staff: str,
    present: { type: "integer" }, absent: { type: "integer" },
    half: { type: "integer" }, leave: { type: "integer" },
  }),
  schema: z.strictObject({
    from: dateArg,
    to: dateArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const where = {
        businessId: ctx.businessId,
        date: { gte: from, lte: to },
      };
      const [byStatus, byStaffStatus] = await Promise.all([
        prisma.staffAttendance.groupBy({ by: ["status"], where, _count: true }),
        prisma.staffAttendance.groupBy({ by: ["staffId", "status"], where, _count: true }),
      ]);
      const perStaff = new Map<string, Record<string, number>>();
      for (const g of byStaffStatus) {
        const row = perStaff.get(g.staffId) ?? {};
        row[g.status] = g._count;
        perStaff.set(g.staffId, row);
      }
      const staffIds = [...perStaff.keys()].sort();
      const staff = staffIds.length
        ? await prisma.staff.findMany({
            where: { businessId: ctx.businessId, id: { in: staffIds } },
            select: { id: true, name: true, active: true },
          })
        : [];
      const staffById = new Map(staff.map((s) => [s.id, s]));
      const all = staffIds
        .map((staffId) => {
          const counts = perStaff.get(staffId) ?? {};
          return {
            staffId,
            staff: staffById.get(staffId)?.name ?? null,
            active: staffById.get(staffId)?.active ?? null,
            present: counts.PRESENT ?? 0,
            absent: counts.ABSENT ?? 0,
            half: counts.HALF ?? 0,
            leave: counts.LEAVE ?? 0,
            totalDays: Object.values(counts).reduce((a, n) => a + n, 0),
          };
        })
        .sort((a, b) => (a.staff ?? "").localeCompare(b.staff ?? ""));
      const page = all.slice(args.offset, args.offset + args.limit);
      const totals: Record<string, number> = {};
      for (const g of byStatus) totals[g.status] = g._count;
      return {
        from,
        to,
        ...pageMeta(all.length, args.offset, page.length),
        limit: args.limit,
        totals: {
          present: totals.PRESENT ?? 0,
          absent: totals.ABSENT ?? 0,
          half: totals.HALF ?? 0,
          leave: totals.LEAVE ?? 0,
          staffCount: all.length,
        },
        byStaff: page,
      };
    }),
});

// ---------- payroll ----------

const payrollSummary = tool({
  name: "payroll_summary",
  title: "Payroll summary",
  description:
    "Payroll aggregates for one month (default the current month): how many staff were paid, total base salary, deductions, commission, bonuses, deposits held and net paid, plus outstanding staff advances and bonuses. Totals and counts only — no individual's salary, national ID, date of birth or pay account. Money in currency units.",
  inputSchema: jObj({
    month: {
      type: "string",
      pattern: "^\\d{4}-(0[1-9]|1[0-2])$",
      description: "Payroll month YYYY-MM (default current month)",
    },
  }),
  outputSchema: {
    type: "object",
    properties: {
      month: { type: "string" },
      activeStaff: { type: "integer" },
      paidStaff: { type: "integer" },
      payments: { type: "integer" },
      baseSalaryTotal: num,
      netTotal: num,
      outstandingAdvances: {
        type: "object",
        properties: { count: { type: "integer" }, amount: num },
        additionalProperties: true,
      },
    },
    additionalProperties: true,
  },
  schema: z.strictObject({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM")
      .refine(isValidMonth, "Not a real month")
      .optional(),
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const month = args.month ?? todayBusinessDate().slice(0, 7);
      const monthStart = `${month}-01`;
      const nextMonth =
        month.slice(5) === "12"
          ? `${Number(month.slice(0, 4)) + 1}-01`
          : `${month.slice(0, 4)}-${String(Number(month.slice(5)) + 1).padStart(2, "0")}`;
      const monthEnd = addDays(`${nextMonth}-01`, -1);
      const [activeStaff, payments, advances, bonuses] = await Promise.all([
        prisma.staff.count({ where: { businessId: ctx.businessId, active: true } }),
        prisma.staffSalaryPayment.aggregate({
          where: { businessId: ctx.businessId, month, voidedAt: null },
          _count: true,
          _sum: {
            baseSalary: true,
            absentDeduction: true,
            advanceDeduction: true,
            commission: true,
            bonus: true,
            attendanceBonus: true,
            otherDeduction: true,
            deposit: true,
            bonusHeld: true,
            net: true,
          },
        }),
        prisma.staffAdvance.aggregate({
          where: {
            businessId: ctx.businessId,
            voidedAt: null,
            salaryPaymentId: null,
          },
          _count: true,
          _sum: { amount: true },
        }),
        prisma.staffBonus.groupBy({
          by: ["held"],
          where: {
            businessId: ctx.businessId,
            voidedAt: null,
            date: { gte: monthStart, lte: monthEnd },
          },
          _count: true,
          _sum: { amount: true },
        }),
      ]);
      const paidStaffRows = await prisma.staffSalaryPayment.findMany({
        where: { businessId: ctx.businessId, month, voidedAt: null },
        select: { staffId: true },
        distinct: ["staffId"],
      });
      const bonusOf = (held: boolean) => bonuses.find((b) => b.held === held);
      return {
        month,
        activeStaff,
        paidStaff: paidStaffRows.length,
        payments: payments._count,
        baseSalaryTotal: m(payments._sum.baseSalary ?? 0n),
        absentDeductionTotal: m(payments._sum.absentDeduction ?? 0n),
        advanceDeductionTotal: m(payments._sum.advanceDeduction ?? 0n),
        commissionTotal: m(payments._sum.commission ?? 0n),
        bonusTotal: m(payments._sum.bonus ?? 0n),
        attendanceBonusTotal: m(payments._sum.attendanceBonus ?? 0n),
        otherDeductionTotal: m(payments._sum.otherDeduction ?? 0n),
        depositHeldTotal: m(payments._sum.deposit ?? 0n),
        bonusHeldTotal: m(payments._sum.bonusHeld ?? 0n),
        netTotal: m(payments._sum.net ?? 0n),
        outstandingAdvances: {
          count: advances._count,
          amount: m(advances._sum.amount ?? 0n),
        },
        bonusesInMonth: {
          paidOut: {
            count: bonusOf(false)?._count ?? 0,
            amount: m(bonusOf(false)?._sum.amount ?? 0n),
          },
          held: {
            count: bonusOf(true)?._count ?? 0,
            amount: m(bonusOf(true)?._sum.amount ?? 0n),
          },
        },
      };
    }),
});

// ---------- stock transfers ----------

const listStockTransfers = tool({
  name: "list_stock_transfers",
  title: "List stock transfers",
  description:
    "Stock transfers between branches, newest first, with their lines (item, quantity, unit cost, IMEIs) and the value moved. A branchId matches transfers into or out of that branch; a branch-limited token only sees transfers touching its branches. Money in currency units.",
  inputSchema: jObj({
    status: { type: "string", enum: ["COMPLETED", "CANCELLED"] },
    branchId: jBranch,
    from: jDate("Start date YYYY-MM-DD (no default: all dates)"),
    to: jDate("End date YYYY-MM-DD (no default: all dates)"),
    search: jStr("Match transfer number or notes"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("transfers", {
    id: { type: "string" }, txnNo: { type: "string" }, status: { type: "string" },
    date: { type: "string" }, totalQuantity: { type: "integer" }, totalValue: num,
  }),
  schema: z.strictObject({
    status: z.enum(["COMPLETED", "CANCELLED"]).optional(),
    branchId: branchArg,
    from: dateArg,
    to: dateArg,
    search: searchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    if (args.from && args.to && args.from > args.to)
      throw new McpToolError("from must not be after to");
    const resolved = resolveBranchId(ctx, args.branchId);
    const and: Prisma.StockTransferWhereInput[] = [];
    if (resolved) and.push({ OR: [{ fromBranchId: resolved }, { toBranchId: resolved }] });
    else if (ctx.branchIds.length)
      and.push({
        OR: [
          { fromBranchId: { in: [...ctx.branchIds] } },
          { toBranchId: { in: [...ctx.branchIds] } },
        ],
      });
    if (args.search)
      and.push({ OR: [{ txnNo: contains(args.search) }, { notes: contains(args.search) }] });
    const finalWhere: Prisma.StockTransferWhereInput = {
      businessId: ctx.businessId,
      ...(args.status ? { status: args.status } : {}),
      ...(args.from || args.to
        ? {
            date: {
              ...(args.from ? { gte: args.from } : {}),
              ...(args.to ? { lte: args.to } : {}),
            },
          }
        : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const [total, rows, branches] = await Promise.all([
      prisma.stockTransfer.count({ where: finalWhere }),
      prisma.stockTransfer.findMany({
        where: finalWhere,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        skip: args.offset,
        take: args.limit,
        include: {
          lines: {
            include: { item: { select: { id: true, name: true, sku: true } } },
          },
        },
      }),
      branchNames(ctx.businessId),
    ]);
    return {
      ...pageMeta(total, args.offset, rows.length),
      limit: args.limit,
      transfers: rows.map((r) => ({
        id: r.id,
        txnNo: r.txnNo,
        status: r.status,
        date: r.date,
        fromBranchId: r.fromBranchId,
        fromBranch: branches.get(r.fromBranchId) ?? null,
        toBranchId: r.toBranchId,
        toBranch: branches.get(r.toBranchId) ?? null,
        notes: r.notes,
        lineCount: r.lines.length,
        totalQuantity: r.lines.reduce((a, l) => a + l.quantity, 0),
        totalValue: m(r.lines.reduce((a, l) => a + l.unitCost * BigInt(l.quantity), 0n)),
        lines: r.lines.map((l) => ({
          itemId: l.itemId,
          item: l.item.name,
          sku: l.item.sku,
          quantity: l.quantity,
          unitCost: m(l.unitCost),
          imeis: l.imeis ? l.imeis.split(",").map((s) => s.trim()).filter(Boolean) : [],
        })),
        cancelledAt: iso(r.cancelledAt),
        cancelReason: r.cancelReason,
        createdAt: iso(r.createdAt),
      })),
    };
  },
});

// ---------- trade-ins ----------

const listTradeIns = tool({
  name: "list_trade_ins",
  title: "List trade-ins",
  description:
    "Second-hand phones bought from customers (trade-in purchases), newest first: seller, amount paid, the item lines, and each unit's IMEI with its QC state (QC, IN_REPAIR, IN_STOCK, SOLD), grade, body condition and battery health. Money in currency units.",
  inputSchema: jObj({
    status: { type: "string", enum: ["COMPLETED", "CANCELLED"] },
    search: jStr("Match purchase number, reference or notes"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: listOutput("tradeIns", {
    id: { type: "string" }, txnNo: { type: "string" }, status: { type: "string" },
    date: { type: "string" }, total: num,
  }),
  schema: z.strictObject({
    status: z.enum(["COMPLETED", "CANCELLED"]).optional(),
    search: searchArg,
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      tradeIn: true,
      deletedAt: null,
      ...branchFilter(ctx, args.branchId),
      ...(args.status ? { status: args.status } : {}),
      ...(args.search
        ? {
            OR: [
              { txnNo: contains(args.search) },
              { reference: contains(args.search) },
              { notes: contains(args.search) },
            ],
          }
        : {}),
    };
    const [total, agg, rows, branches] = await Promise.all([
      prisma.purchase.count({ where }),
      prisma.purchase.aggregate({ where, _sum: { total: true } }),
      prisma.purchase.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        skip: args.offset,
        take: args.limit,
        include: {
          lines: {
            include: { item: { select: { id: true, name: true, sku: true } } },
          },
        },
      }),
      branchNames(ctx.businessId),
    ]);
    const purchaseIds = rows.map((r) => r.id);
    const [serials, sellers] = await Promise.all([
      purchaseIds.length
        ? prisma.itemSerial.findMany({
            where: { businessId: ctx.businessId, purchaseId: { in: purchaseIds } },
            select: {
              id: true, purchaseId: true, itemId: true, imei: true, status: true,
              cost: true, repairCost: true, qcGrade: true, bodyCondition: true,
              batteryHealth: true, qcNote: true, receivedAt: true, soldAt: true,
            },
            orderBy: { receivedAt: "asc" },
          })
        : [],
      (() => {
        const ids = [...new Set(rows.map((r) => r.supplierId).filter((id): id is string => !!id))];
        return ids.length
          ? prisma.contact.findMany({
              where: { businessId: ctx.businessId, id: { in: ids } },
              select: { id: true, name: true, phone: true },
            })
          : [];
      })(),
    ]);
    const serialsByPurchase = new Map<string, typeof serials>();
    for (const s of serials) {
      if (!s.purchaseId) continue;
      const list = serialsByPurchase.get(s.purchaseId) ?? [];
      list.push(s);
      serialsByPurchase.set(s.purchaseId, list);
    }
    const sellerById = new Map(sellers.map((s) => [s.id, s]));
    return {
      ...pageMeta(total, args.offset, rows.length),
      limit: args.limit,
      totalPaid: m(agg._sum.total ?? 0n),
      tradeIns: rows.map((r) => ({
        id: r.id,
        txnNo: r.txnNo,
        status: r.status,
        date: r.date,
        branchId: r.branchId,
        branch: branches.get(r.branchId) ?? null,
        seller: r.supplierId ? sellerById.get(r.supplierId)?.name ?? null : null,
        sellerPhone: r.supplierId ? sellerById.get(r.supplierId)?.phone ?? null : null,
        total: m(r.total),
        paidAmount: m(r.paidAmount),
        paymentStatus: r.paymentStatus,
        reference: r.reference,
        notes: r.notes,
        lines: r.lines.map((l) => ({
          itemId: l.itemId,
          item: l.item.name,
          sku: l.item.sku,
          quantity: l.quantity,
          unitCost: m(l.unitCost),
          lineTotal: m(l.lineTotal),
        })),
        units: (serialsByPurchase.get(r.id) ?? []).map((s) => ({
          serialId: s.id,
          itemId: s.itemId,
          imei: s.imei,
          status: s.status,
          cost: m(s.cost),
          repairCost: m(s.repairCost),
          qcGrade: s.qcGrade,
          bodyCondition: s.bodyCondition,
          batteryHealth: s.batteryHealth,
          qcNote: s.qcNote,
          receivedAt: iso(s.receivedAt),
          soldAt: iso(s.soldAt),
        })),
      })),
    };
  },
});

export const extraReadTools: McpToolDef[] = [
  listPawns,
  moneyServiceSummary,
  dailyCloseStatus,
  listStockCounts,
  listPartOrders,
  attendanceSummary,
  payrollSummary,
  listStockTransfers,
  listTradeIns,
];
