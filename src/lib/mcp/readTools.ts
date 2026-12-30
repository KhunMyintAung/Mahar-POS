import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, dateRangeUtc, isValidBusinessDate, todayBusinessDate } from "@/lib/dates";
import { inShopZone } from "@/lib/shopZone";
import { partnerSheetTotals, type PartnerWorkspaceJob } from "@/lib/partnerWorkspace";
import { readPartnerWorkspace } from "@/services/partnerWorkspaceService";
import { buildReport } from "@/services/reportService";
import { computeDayExpense, computeDayIncome, computeDaySummary } from "@/services/summaryService";
import { billerAuditList } from "@/services/billerAuditService";
import { withPaymentsSince } from "@/lib/purchasePaid";
import {
  MAX_LIST,
  McpToolError,
  resolveBranchId,
  type McpContext,
  type McpFineScope,
  type McpScope,
  type McpToolDef,
} from "./types";

/**
 * Read-only MCP tools. Every query is scoped to ctx.businessId, and to the
 * token's branches when it has any (empty branchIds = all branches).
 * Money is stored as BigInt minor units (scale 100) and returned as a number
 * in currency units; dates are ISO strings (business dates stay YYYY-MM-DD).
 * Secrets never leave: no password/token hashes, no partner portal ids.
 */

// ---------- helpers ----------

/** Minor units -> currency units as a number (150025n -> 1500.25). */
const m = (v: bigint | null | undefined): number | null =>
  v === null || v === undefined ? null : Number(v) / 100;
/** Minor units held in a string (partner receipts, biller audit rows). */
const ms = (v: string | null | undefined): number | null =>
  v === null || v === undefined || v === "" ? null : Number(BigInt(v)) / 100;
/** Decimal string already in currency units (partner quote "15000.50"). */
const dec = (v: string | null | undefined): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v);
const iso = (d: Date | null | undefined): string | null => d?.toISOString() ?? null;

type BranchFilter = { branchId?: string | { in: string[] } };

// ---------- branch argument validation ----------

/** Branch ids are uuid()s in production; legacy/manual ids may be slugs, so
 *  the format check accepts letters/digits/-/_ only (no spaces or symbols). */
const BRANCH_ID_FORMAT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export function isValidBranchIdFormat(branchId: unknown): branchId is string {
  return typeof branchId === "string" && BRANCH_ID_FORMAT.test(branchId);
}

export type BranchArgCheck =
  | { ok: true }
  | { ok: false; code: "BRANCH_NOT_FOUND" | "BRANCH_FORBIDDEN"; message: string };

/**
 * Pure branch-argument decision, given whether the branch exists in the
 * caller's business and the token's allowed branches (empty = all branches).
 * No branchId requested is always fine (the token scope then applies).
 * A malformed or unknown id is BRANCH_NOT_FOUND; a real branch of this
 * business that the token may not touch is BRANCH_FORBIDDEN. Existence is
 * decided before scope, per the audit contract.
 */
export function checkBranchArg(
  requested: string | null | undefined,
  existsInBusiness: boolean,
  allowedBranchIds: readonly string[],
): BranchArgCheck {
  if (requested === undefined || requested === null) return { ok: true };
  if (!isValidBranchIdFormat(requested) || !existsInBusiness) {
    return {
      ok: false,
      code: "BRANCH_NOT_FOUND",
      message: `BRANCH_NOT_FOUND: branchId "${requested}" does not exist in this shop; call the branches tool for valid branch ids`,
    };
  }
  if (allowedBranchIds.length && !allowedBranchIds.includes(requested)) {
    return {
      ok: false,
      code: "BRANCH_FORBIDDEN",
      message: `BRANCH_FORBIDDEN: branchId "${requested}" exists but is outside this token's allowed branches`,
    };
  }
  return { ok: true };
}

/**
 * Validate a tool's branchId argument against the database and the token's
 * branch scope, throwing an McpToolError whose message carries
 * BRANCH_NOT_FOUND / BRANCH_FORBIDDEN. Applied centrally by tool() below to
 * every read tool that takes a branchId (dashboard, items, stock, sales,
 * purchases, repairs, wallets, credit, reports, exports' read counterparts,
 * audit logs, …) and imported by extraReadTools.ts for its tools.
 */
export async function validateBranchArg(
  ctx: McpContext,
  requested?: string | null,
): Promise<void> {
  if (requested === undefined || requested === null) return;
  // Malformed ids never reach the database.
  const exists = isValidBranchIdFormat(requested)
    ? (await prisma.branch.findFirst({
        where: { id: requested, businessId: ctx.businessId },
        select: { id: true },
      })) !== null
    : false;
  const check = checkBranchArg(requested, exists, ctx.branchIds);
  if (!check.ok) throw new McpToolError(check.message);
}

// ---------- alias conflict validation ----------

/** Argument pairs where the second name is an alias of the first. */
export const READ_ARG_ALIASES: readonly (readonly [string, string])[] = [
  ["include_inactive", "includeInactive"],
  ["customer_id", "customerId"],
  ["item_id", "itemId"],
  ["supplier_id", "supplierId"],
  ["payment_status", "paymentStatus"],
  ["imei", "serial"],
];

/**
 * Reject a call that passes both spellings of an aliased argument with
 * different values — silently preferring one spelling hides caller bugs.
 * Passing both with the same value, or only one, is fine.
 */
export function assertNoAliasConflict(args: Record<string, unknown>): void {
  for (const [canonical, alias] of READ_ARG_ALIASES) {
    const a = args[canonical];
    const b = args[alias];
    if (a !== undefined && b !== undefined && a !== b) {
      throw new McpToolError(
        `ALIAS_CONFLICT: ${canonical} and ${alias} are the same argument but were given different values; pass only one`,
      );
    }
  }
}

/** Branch where-clause honouring the token scope; throws for a branch outside it. */
function branchFilter(ctx: McpContext, requested?: string | null): BranchFilter {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) return { branchId: resolved };
  if (ctx.branchIds.length) return { branchId: { in: [...ctx.branchIds] } };
  return {};
}

/** Branch id list for services that take one (undefined = all branches). */
function branchIdsOf(ctx: McpContext, requested?: string | null): string[] | undefined {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) return [resolved];
  return ctx.branchIds.length ? [...ctx.branchIds] : undefined;
}

/** Branch where-clause for rows whose branchId may be null (contacts, wallets,
 *  billers, audit rows): a null branch is shared by every branch, so a
 *  branch-scoped token still sees it. Matches export_customers_csv/writeTools. */
function sharedBranchWhere(
  ctx: McpContext,
  requested?: string | null,
): { OR: ({ branchId: string } | { branchId: null } | { branchId: { in: string[] } })[] } | { OR?: undefined } {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) return { OR: [{ branchId: resolved }, { branchId: null }] };
  if (ctx.branchIds.length) return { OR: [{ branchId: { in: [...ctx.branchIds] } }, { branchId: null }] };
  return {};
}

/** A category (by id or exact name) plus every descendant category id, so a
 *  filter on a parent category includes its sub-categories. Empty when the
 *  category does not exist in this business. */
async function categoryIdsWithDescendants(businessId: string, category: string): Promise<string[]> {
  const cats = await prisma.itemCategory.findMany({
    where: { businessId },
    select: { id: true, name: true, parentId: true },
  });
  const wanted = category.toLowerCase();
  const ids = new Set(
    cats.filter((c) => c.id === category || c.name.toLowerCase() === wanted).map((c) => c.id),
  );
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of cats) {
      if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) {
        ids.add(c.id);
        grew = true;
      }
    }
  }
  return [...ids];
}

/** Run with the shop's timezone active, so "today" and day ranges are the shop's. */
const zoned = <T>(ctx: McpContext, fn: () => Promise<T>): Promise<T> =>
  inShopZone(ctx.businessId, fn);

const limitArg = z.number().int().min(1).max(MAX_LIST).default(50);
const offsetArg = z.number().int().min(0).max(1_000_000).default(0);
/** include_inactive, with the camelCase includeInactive accepted as an alias. */
const inactiveArg = {
  include_inactive: z.boolean().optional(),
  includeInactive: z.boolean().optional(),
};
const wantsInactive = (a: { include_inactive?: boolean; includeInactive?: boolean }): boolean =>
  a.include_inactive ?? a.includeInactive ?? false;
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

/** UTC range covering whole business dates, for DateTime columns (receivedAt, createdAt...).
 *  Call inside zoned() so the shop timezone applies. */
const dateTimeRange = (from: string, to: string) => ({
  gte: dateRangeUtc(from).gte,
  lt: dateRangeUtc(to).lt,
});

const contains = (q: string) => ({ contains: q, mode: "insensitive" as const });

/** Pagination fields added to every list result (backward compatible):
 *  pass nextOffset back as offset for the following page. */
function pageFields(total: number, offset: number, limit: number, returned: number) {
  const hasMore = offset + returned < total;
  return { offset, limit, hasMore, nextOffset: hasMore ? offset + returned : null };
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
const jBranch = jStr("Branch id to limit to (must exist in this shop and be within this token's branches; otherwise BRANCH_NOT_FOUND / BRANCH_FORBIDDEN)");
const jOffset = {
  type: "integer",
  minimum: 0,
  default: 0,
  description: "Rows to skip for pagination; pass nextOffset from the previous page (default 0)",
};
const jInactive = (what: string) => ({
  include_inactive: jBool(`Include inactive ${what} (default false)`),
  includeInactive: jBool("Alias of include_inactive"),
});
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

/** Permissive output schema: names the top-level fields a tool returns
 *  ("integer|null" for nullable) without forbidding extra fields. */
const jOut = (props: Record<string, string>) => ({
  type: "object",
  additionalProperties: true,
  properties: Object.fromEntries(
    Object.entries(props).map(([k, v]) => [k, { type: v.includes("|") ? v.split("|") : v }]),
  ),
});
const pageOut = {
  total: "integer", offset: "integer", limit: "integer",
  hasMore: "boolean", nextOffset: "integer|null",
};

function tool<S extends z.ZodType>(def: {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  /** Defaults to "read"; list_audit_logs is admin-scope with an audit:read
   *  fine-scope alternative (see fineScope). */
  scope?: McpScope;
  fineScope?: McpFineScope | null;
  schema: S;
  run: (ctx: McpContext, args: z.infer<S>) => Promise<unknown>;
}): McpToolDef {
  const { run, ...rest } = def;
  return {
    ...rest,
    scope: def.scope ?? "read",
    // Every tool here is read-only and safe to retry. The server derives
    // readOnlyHint from scope and idempotentHint from this flag; export
    // tools live in writeTools.ts and must set the same hints there.
    idempotent: true,
    run: async (ctx: McpContext, args: z.infer<S>) => {
      const a = (args ?? {}) as Record<string, unknown>;
      assertNoAliasConflict(a);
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

async function contactNames(businessId: string, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Map<string, string>();
  const rows = await prisma.contact.findMany({
    where: { businessId, id: { in: wanted } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((c) => [c.id, c.name]));
}

// ---------- dashboard ----------

const dashboardSummary = tool({
  name: "dashboard_summary",
  title: "Dashboard summary",
  description:
    "Today at a glance for the shop (or one branch): income, expenses, sales count and profit, wallet and biller balances, credit owed by customers, payables owed to suppliers, open repairs and low-stock count. Money in currency units.",
  inputSchema: jObj({ branchId: jBranch }),
  outputSchema: jOut({
    business: "string|null", currency: "string|null", timezone: "string|null",
    date: "string", branchId: "string|null", today: "object", wallets: "object",
    billers: "array", credit: "object", payables: "object",
    openRepairs: "integer", lowStockCount: "integer",
    itemCount: "integer", customerCount: "integer",
  }),
  schema: z.strictObject({ branchId: branchArg }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const branchIds = branchIdsOf(ctx, args.branchId);
      const bf = branchFilter(ctx, args.branchId);
      const date = todayBusinessDate();
      const [business, summary, income, expense, salesAgg, purchasesAgg, billers, openRepairs, items, counts] =
        await Promise.all([
          prisma.business.findUnique({
            where: { id: ctx.businessId },
            select: { name: true, currency: true, timezone: true },
          }),
          computeDaySummary(prisma, ctx.businessId, date, branchIds),
          computeDayIncome(prisma, ctx.businessId, date, branchIds),
          computeDayExpense(prisma, ctx.businessId, date, branchIds),
          prisma.sale.aggregate({
            where: { businessId: ctx.businessId, deletedAt: null, status: "COMPLETED", date, ...bf },
            _sum: { total: true, profit: true },
            _count: true,
          }),
          prisma.purchase.aggregate({
            where: { businessId: ctx.businessId, deletedAt: null, status: "COMPLETED", date, ...bf },
            _sum: { total: true },
            _count: true,
          }),
          prisma.biller.findMany({
            where: { businessId: ctx.businessId, deletedAt: null, active: true, ...sharedBranchWhere(ctx, args.branchId) },
            select: { name: true, currency: true, currentBalance: true },
            orderBy: { name: "asc" },
          }),
          prisma.repairJob.count({
            where: {
              businessId: ctx.businessId,
              deletedAt: null,
              status: { notIn: ["DELIVERED", "CANCELLED"] },
              ...bf,
            },
          }),
          prisma.item.findMany({
            where: { businessId: ctx.businessId, deletedAt: null, active: true, trackStock: true, minStock: { gt: 0 } },
            select: { minStock: true, stockLevels: { where: bf, select: { quantity: true } } },
          }),
          Promise.all([
            prisma.item.count({ where: { businessId: ctx.businessId, deletedAt: null, active: true } }),
            // Customers and debtors, including shared (branchId null) contacts,
            // matching list_customers' default.
            prisma.contact.count({
              where: {
                businessId: ctx.businessId, deletedAt: null, active: true,
                type: { in: ["CUSTOMER", "DEBTOR"] },
                ...sharedBranchWhere(ctx, args.branchId),
              },
            }),
          ]),
        ]);
      const lowStockCount = items.filter(
        (it) => it.stockLevels.reduce((a, l) => a + l.quantity, 0) < it.minStock,
      ).length;
      return {
        business: business?.name ?? null,
        currency: business?.currency ?? null,
        timezone: business?.timezone ?? null,
        date,
        branchId: args.branchId ?? (branchIds?.length === 1 ? branchIds[0] : null),
        today: {
          income: m(income.total),
          incomeLines: income.lines.map((l) => ({ label: l.label, amount: m(l.amount) })),
          expense: m(expense.total),
          expenseLines: expense.lines.map((l) => ({ label: l.label, amount: m(l.amount) })),
          netCashMovement: m(summary.general.netCashMovement),
          salesCount: salesAgg._count,
          salesTotal: m(salesAgg._sum.total ?? 0n),
          salesProfit: m(salesAgg._sum.profit ?? 0n),
          purchasesCount: purchasesAgg._count,
          purchasesTotal: m(purchasesAgg._sum.total ?? 0n),
        },
        wallets: {
          total: m(summary.wallets.totalMmk),
          totalThb: summary.wallets.thbWallets ? m(summary.wallets.totalThb) : null,
          lowBalance: summary.wallets.lowBalance.map((w) => ({
            id: w.id,
            name: w.name,
            balance: m(w.currentBalance),
            minBalance: m(w.minBalance),
          })),
        },
        billers: billers.map((b) => ({ name: b.name, currency: b.currency, balance: m(b.currentBalance) })),
        credit: {
          newToday: m(summary.credit.newIssued),
          collectedToday: m(summary.credit.collected),
          outstanding: m(summary.credit.outstanding),
        },
        payables: {
          newToday: m(summary.payable.newIssued),
          paidToday: m(summary.payable.paid),
          outstanding: m(summary.payable.outstanding),
        },
        openRepairs,
        lowStockCount,
        itemCount: counts[0],
        customerCount: counts[1],
      };
    }),
});

// ---------- items & stock ----------

const itemSelect = {
  id: true, name: true, sku: true, barcode: true, model: true, variant: true,
  costPrice: true, sellingPrice: true, currency: true, minStock: true,
  active: true, trackStock: true, trackSerial: true, condition: true,
  fitsModel: true, batteryHealth: true, expiresAt: true, description: true,
  onlineVisible: true,
  images: { select: { id: true, url: true }, orderBy: [{ sort: "asc" as const }, { createdAt: "asc" as const }] },
  category: { select: { id: true, name: true } },
  unit: { select: { id: true, name: true } },
} as const;

type ItemRow = {
  id: string; name: string; sku: string; barcode: string | null;
  model: string | null; variant: string | null; costPrice: bigint;
  sellingPrice: bigint; currency: string; minStock: number; active: boolean;
  trackStock: boolean; trackSerial: boolean; condition: string | null;
  fitsModel: string | null; batteryHealth: number | null; expiresAt: Date | null;
  description: string | null; onlineVisible: boolean;
  images: { id: string; url: string | null }[];
  category: { id: string; name: string } | null;
  unit: { id: string; name: string } | null;
  stockLevels: { branchId: string; quantity: number }[];
};

function itemOut(it: ItemRow, names: Map<string, string>) {
  const totalStock = it.stockLevels.reduce((a, l) => a + l.quantity, 0);
  return {
    id: it.id,
    name: it.name,
    sku: it.sku,
    barcode: it.barcode,
    model: it.model,
    variant: it.variant,
    category: it.category?.name ?? null,
    categoryId: it.category?.id ?? null,
    unit: it.unit?.name ?? null,
    unitId: it.unit?.id ?? null,
    costPrice: m(it.costPrice),
    price: m(it.sellingPrice),
    currency: it.currency,
    minStock: it.minStock,
    trackStock: it.trackStock,
    trackSerial: it.trackSerial,
    active: it.active,
    condition: it.condition,
    fitsModel: it.fitsModel,
    batteryHealth: it.batteryHealth,
    expiresAt: it.expiresAt ? it.expiresAt.toISOString().slice(0, 10) : null,
    description: it.description,
    onlineVisible: it.onlineVisible,
    imageCount: it.images.length,
    images: it.images.map((im) => ({ id: im.id, url: im.url ?? `/api/public/item-image/${im.id}`, external: Boolean(im.url) })),
    totalStock,
    lowStock: it.trackStock && it.minStock > 0 && totalStock < it.minStock,
    stockByBranch: it.stockLevels.map((l) => ({
      branchId: l.branchId,
      branch: names.get(l.branchId) ?? null,
      quantity: l.quantity,
    })),
  };
}

const listItems = tool({
  name: "list_items",
  title: "List items",
  description:
    "Search the item catalogue by name, SKU, barcode, model or fitted-model tag. Optionally filter by category (id or exact name, including its sub-categories), branch stock, low stock only, or Online Shop visibility (online_visible). Each item carries onlineVisible, imageCount and image urls. Paginated with limit/offset (nextOffset/hasMore in the result). Prices in currency units; totalStock is summed over the branches in scope.",
  inputSchema: jObj({
    search: jStr("Text to match against name, SKU, barcode, model and tags"),
    category: jStr("Category id or exact category name; sub-categories are included"),
    branchId: jBranch,
    low_stock_only: jBool("Only items whose stock in scope is below their minimum"),
    online_visible: jBool("True = only items shown in the Online Shop; false = only hidden items"),
    ...jInactive("items"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, items: "array" }),
  schema: z.strictObject({
    search: searchArg,
    category: z.string().trim().min(1).max(200).optional(),
    branchId: branchArg,
    low_stock_only: z.boolean().default(false),
    online_visible: z.boolean().optional(),
    ...inactiveArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const bf = branchFilter(ctx, args.branchId);
    const and: Prisma.ItemWhereInput[] = [];
    if (args.search) {
      const q = args.search;
      and.push({
        OR: [
          { name: contains(q) }, { sku: contains(q) }, { barcode: contains(q) },
          { model: contains(q) }, { variant: contains(q) }, { fitsModel: contains(q) },
          { barcodes: { some: { code: contains(q) } } },
          { modelTags: { some: { name: contains(q) } } },
        ],
      });
    }
    if (args.category) {
      const categoryIds = await categoryIdsWithDescendants(ctx.businessId, args.category);
      and.push({ categoryId: { in: categoryIds } });
    }
    const where = {
      businessId: ctx.businessId,
      deletedAt: null,
      ...(wantsInactive(args) ? {} : { active: true }),
      ...(args.online_visible !== undefined ? { onlineVisible: args.online_visible } : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const query = {
      where,
      orderBy: { name: "asc" as const },
      select: { ...itemSelect, stockLevels: { where: bf, select: { branchId: true, quantity: true } } },
    };
    const names = await branchNames(ctx.businessId);
    if (args.low_stock_only) {
      // Stock-vs-minimum is a computed comparison, so filter after the fetch.
      const all = await prisma.item.findMany(query);
      const low = all.filter(
        (it) => it.trackStock && it.minStock > 0 &&
          it.stockLevels.reduce((a, l) => a + l.quantity, 0) < it.minStock,
      );
      const page = low.slice(args.offset, args.offset + args.limit);
      return {
        total: low.length,
        ...pageFields(low.length, args.offset, args.limit, page.length),
        items: page.map((it) => itemOut(it, names)),
      };
    }
    const [total, rows] = await Promise.all([
      prisma.item.count({ where }),
      prisma.item.findMany({ ...query, take: args.limit, skip: args.offset }),
    ]);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      items: rows.map((it) => itemOut(it, names)),
    };
  },
});

const getItem = tool({
  name: "get_item",
  title: "Get item",
  description:
    "One item by id, SKU or barcode (including extra barcodes), with per-branch stock, Online Shop visibility and photos (onlineVisible, imageCount, images), and in-stock serials/IMEIs for serial-tracked items.",
  inputSchema: jObj(
    { id: jStr("Item id"), code: jStr("SKU or barcode") },
  ),
  outputSchema: jOut({
    id: "string", name: "string", sku: "string", totalStock: "integer",
    stockByBranch: "array", extraBarcodes: "array", modelTags: "array",
    inStockSerials: "array",
  }),
  schema: z
    .strictObject({
      id: z.string().min(1).max(100).optional(),
      code: z.string().trim().min(1).max(200).optional(),
    })
    .refine((a) => a.id || a.code, { message: "Give id or code (SKU/barcode)" }),
  run: async (ctx, args) => {
    const bf = branchFilter(ctx);
    const item = await prisma.item.findFirst({
      where: {
        businessId: ctx.businessId,
        deletedAt: null,
        ...(args.id
          ? { id: args.id }
          : {
              OR: [
                { sku: { equals: args.code, mode: "insensitive" as const } },
                { barcode: { equals: args.code, mode: "insensitive" as const } },
                { barcodes: { some: { code: { equals: args.code, mode: "insensitive" as const } } } },
              ],
            }),
      },
      select: {
        ...itemSelect,
        stockLevels: { where: bf, select: { branchId: true, quantity: true } },
        barcodes: { select: { code: true } },
        modelTags: { select: { name: true } },
        serials: {
          where: { status: "IN_STOCK", ...bf },
          select: { imei: true, branchId: true, bodyCondition: true, qcGrade: true, batteryHealth: true },
          take: MAX_LIST,
          orderBy: { receivedAt: "asc" },
        },
      },
    });
    if (!item) throw new McpToolError("Item not found");
    const names = await branchNames(ctx.businessId);
    return {
      ...itemOut(item, names),
      extraBarcodes: item.barcodes.map((b) => b.code),
      modelTags: item.modelTags.map((t) => t.name),
      inStockSerials: item.serials.map((s) => ({
        imei: s.imei,
        branchId: s.branchId,
        branch: names.get(s.branchId) ?? null,
        // ItemSerial's field is bodyCondition (Item.condition is the item-level one).
        condition: s.bodyCondition,
        bodyCondition: s.bodyCondition,
        qcGrade: s.qcGrade,
        batteryHealth: s.batteryHealth,
      })),
    };
  },
});

const stockLevels = tool({
  name: "stock_levels",
  title: "Stock levels",
  description:
    "Stock quantity per item per branch, lowest first. Optionally one branch, a search text, a category (id or exact name, including sub-categories), or low-stock rows only (quantity below the item minimum). Paginated with limit/offset.",
  inputSchema: jObj({
    branchId: jBranch,
    search: jStr("Match item name or SKU"),
    category: jStr("Category id or exact category name; sub-categories are included"),
    low_stock_only: jBool("Only rows below the item's minimum stock"),
    ...jInactive("items"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, levels: "array" }),
  schema: z.strictObject({
    branchId: branchArg,
    search: searchArg,
    category: z.string().trim().min(1).max(200).optional(),
    low_stock_only: z.boolean().default(false),
    ...inactiveArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const categoryIds = args.category
      ? await categoryIdsWithDescendants(ctx.businessId, args.category)
      : undefined;
    const where = {
      ...branchFilter(ctx, args.branchId),
      item: {
        businessId: ctx.businessId,
        deletedAt: null,
        ...(wantsInactive(args) ? {} : { active: true }),
        trackStock: true,
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
        ...(args.search ? { OR: [{ name: contains(args.search) }, { sku: contains(args.search) }] } : {}),
      },
    };
    const query = {
      where,
      orderBy: [{ quantity: "asc" as const }, { item: { name: "asc" as const } }],
      select: {
        branchId: true,
        quantity: true,
        item: { select: { id: true, name: true, sku: true, minStock: true, sellingPrice: true, currency: true } },
      },
    };
    const names = await branchNames(ctx.businessId);
    type LevelRow = {
      branchId: string;
      quantity: number;
      item: { id: string; name: string; sku: string; minStock: number; sellingPrice: bigint; currency: string };
    };
    const out = (r: LevelRow) => ({
      itemId: r.item.id,
      name: r.item.name,
      sku: r.item.sku,
      branchId: r.branchId,
      branch: names.get(r.branchId) ?? null,
      quantity: r.quantity,
      minStock: r.item.minStock,
      lowStock: r.item.minStock > 0 && r.quantity < r.item.minStock,
      price: m(r.item.sellingPrice),
      currency: r.item.currency,
    });
    if (args.low_stock_only) {
      const all = await prisma.stockLevel.findMany(query);
      const low = all.filter((r) => r.item.minStock > 0 && r.quantity < r.item.minStock);
      const page = low.slice(args.offset, args.offset + args.limit);
      return {
        total: low.length,
        ...pageFields(low.length, args.offset, args.limit, page.length),
        levels: page.map(out),
      };
    }
    const [total, rows] = await Promise.all([
      prisma.stockLevel.count({ where }),
      prisma.stockLevel.findMany({ ...query, take: args.limit, skip: args.offset }),
    ]);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      levels: rows.map(out),
    };
  },
});

// ---------- contacts ----------

async function listContacts(
  ctx: McpContext,
  types: string[],
  args: {
    search?: string; branchId?: string; limit: number; offset: number;
    include_inactive?: boolean; includeInactive?: boolean;
  },
) {
  const bf = branchFilter(ctx, args.branchId);
  // Shared contacts (branchId null) belong to every branch: a branch-scoped
  // token must still see them, as in export_customers_csv and writeTools.
  const and: Prisma.ContactWhereInput[] = [sharedBranchWhere(ctx, args.branchId)];
  if (args.search) {
    and.push({
      OR: [
        { name: contains(args.search) },
        { phone: contains(args.search) },
        { telegram: contains(args.search) },
      ],
    });
  }
  const where: Prisma.ContactWhereInput = {
    businessId: ctx.businessId,
    deletedAt: null,
    ...(wantsInactive(args) ? {} : { active: true }),
    type: { in: types },
    AND: and,
  };
  const [total, rows] = await Promise.all([
    prisma.contact.count({ where }),
    prisma.contact.findMany({
      where,
      orderBy: { name: "asc" },
      take: args.limit,
      skip: args.offset,
      select: {
        id: true, name: true, phone: true, telegram: true, address: true,
        type: true, supplierType: true, branchId: true, currency: true, creditLimit: true,
        notes: true, active: true, createdAt: true,
      },
    }),
  ]);
  // Outstanding balance per listed contact (receivables for customers/debtors,
  // payables for suppliers), over the branches in scope.
  const ids = rows.map((r) => r.id);
  const open = { deletedAt: null, status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] }, ...bf };
  const grouped = !ids.length
    ? []
    : types.includes("SUPPLIER")
      ? await prisma.payable.groupBy({
          by: ["supplierId"],
          where: { businessId: ctx.businessId, supplierId: { in: ids }, ...open },
          _sum: { remainingAmount: true },
        }).then((g) => g.map((r) => ({ id: r.supplierId, amount: r._sum.remainingAmount ?? 0n })))
      : await prisma.receivable.groupBy({
          by: ["customerId"],
          where: { businessId: ctx.businessId, customerId: { in: ids }, ...open },
          _sum: { remainingAmount: true },
        }).then((g) => g.map((r) => ({ id: r.customerId, amount: r._sum.remainingAmount ?? 0n })));
  const outstanding = new Map(grouped.map((g) => [g.id, g.amount]));
  const names = await branchNames(ctx.businessId);
  return {
    total,
    ...pageFields(total, args.offset, args.limit, rows.length),
    contacts: rows.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      supplier_type: c.supplierType ?? null,
      phone: c.phone,
      telegram: c.telegram,
      address: c.address,
      branchId: c.branchId,
      branch: c.branchId ? names.get(c.branchId) ?? null : null,
      currency: c.currency,
      creditLimit: m(c.creditLimit),
      outstanding: m(outstanding.get(c.id) ?? 0n),
      notes: c.notes,
      active: c.active,
      createdAt: iso(c.createdAt),
    })),
  };
}

const listCustomers = tool({
  name: "list_customers",
  title: "List customers",
  description:
    "Customers and debtors with contact details, credit limit and how much credit they still owe (outstanding). type filters the contact type: CUSTOMER, DEBTOR, or ALL (default ALL = CUSTOMER + DEBTOR; suppliers are in list_suppliers). Contacts with no branch are shared and always included. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    search: jStr("Match name, phone or Telegram"),
    type: {
      type: "string",
      enum: ["CUSTOMER", "DEBTOR", "ALL"],
      default: "ALL",
      description: "Contact type: CUSTOMER, DEBTOR, or ALL (CUSTOMER + DEBTOR, the default)",
    },
    branchId: jBranch,
    ...jInactive("contacts"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, customers: "array" }),
  schema: z.strictObject({
    search: searchArg,
    type: z.enum(["CUSTOMER", "DEBTOR", "ALL"]).default("ALL"),
    branchId: branchArg,
    ...inactiveArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const types = args.type === "ALL" ? ["CUSTOMER", "DEBTOR"] : [args.type];
    const { contacts, ...page } = await listContacts(ctx, types, args);
    return { ...page, customers: contacts };
  },
});

const listSuppliers = tool({
  name: "list_suppliers",
  title: "List suppliers",
  description:
    "Suppliers and creditors (type SUPPLIER or CREDITOR — a person saved by create_payable is a CREDITOR) with contact details, supplier_type (SALE = goods to sell, SERVICE = repair parts, null = not set yet — purchase_create will ask) and how much the shop still owes them (outstanding payables). Contacts with no branch are shared and always included. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    search: jStr("Match name, phone or Telegram"),
    branchId: jBranch,
    ...jInactive("contacts"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, suppliers: "array" }),
  schema: z.strictObject({
    search: searchArg,
    branchId: branchArg,
    ...inactiveArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const { contacts, ...page } = await listContacts(ctx, ["SUPPLIER", "CREDITOR"], args);
    return { ...page, suppliers: contacts };
  },
});

// ---------- sales & purchases ----------

const saleSelect = {
  id: true, txnNo: true, branchId: true, customerId: true, date: true,
  subtotal: true, discount: true, taxAmount: true, taxRate: true, taxName: true, taxMode: true,
  total: true, paidAmount: true,
  paymentStatus: true, status: true, totalCost: true, profit: true,
  reference: true, notes: true, createdAt: true,
  _count: { select: { lines: true } },
} as const;

type SaleRow = {
  id: string; txnNo: string; branchId: string; customerId: string | null;
  date: string; subtotal: bigint; discount: bigint; total: bigint;
  taxAmount: bigint; taxRate: number; taxName: string | null; taxMode: string | null;
  paidAmount: bigint; paymentStatus: string; status: string;
  totalCost: bigint; profit: bigint; reference: string | null;
  notes: string | null; createdAt: Date; _count: { lines: number };
};

const saleOut = (s: SaleRow, branches: Map<string, string>, customers: Map<string, string>) => ({
  id: s.id,
  saleNo: s.txnNo,
  date: s.date,
  branchId: s.branchId,
  branch: branches.get(s.branchId) ?? null,
  customerId: s.customerId,
  customer: s.customerId ? customers.get(s.customerId) ?? null : null,
  status: s.status,
  paymentStatus: s.paymentStatus,
  subtotal: m(s.subtotal),
  discount: m(s.discount),
  taxAmount: m(s.taxAmount),
  taxRate: s.taxRate,
  taxName: s.taxName,
  taxMode: s.taxMode,
  total: m(s.total),
  paid: m(s.paidAmount),
  balanceDue: m(s.total - s.paidAmount),
  cost: m(s.totalCost),
  profit: m(s.profit),
  lineCount: s._count.lines,
  reference: s.reference,
  notes: s.notes,
  createdAt: iso(s.createdAt),
});

const salesHistory = tool({
  name: "sales_history",
  title: "Sales history",
  description:
    "Sales in a date range (default: last 30 days), newest first, with range totals for completed sales. Filter by customer_id, item_id (sales containing that item), status or payment_status. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
    search: jStr("Match sale number or reference"),
    customer_id: jStr("Only sales to this customer/debtor contact id"),
    customerId: jStr("Alias of customer_id"),
    item_id: jStr("Only sales containing this item id"),
    itemId: jStr("Alias of item_id"),
    status: { type: "string", enum: ["COMPLETED", "CANCELLED"], description: "Sale status" },
    payment_status: {
      type: "string", enum: ["PAID", "PARTIAL", "UNPAID"], description: "Payment status",
    },
    paymentStatus: jStr("Alias of payment_status"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    from: "string", to: "string", ...pageOut, totals: "object", sales: "array",
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg, branchId: branchArg, search: searchArg,
    customer_id: z.string().min(1).max(100).optional(),
    customerId: z.string().min(1).max(100).optional(),
    item_id: z.string().min(1).max(100).optional(),
    itemId: z.string().min(1).max(100).optional(),
    status: z.enum(["COMPLETED", "CANCELLED"]).optional(),
    payment_status: z.enum(["PAID", "PARTIAL", "UNPAID"]).optional(),
    paymentStatus: z.enum(["PAID", "PARTIAL", "UNPAID"]).optional(),
    limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const customerId = args.customer_id ?? args.customerId;
      const itemId = args.item_id ?? args.itemId;
      const paymentStatus = args.payment_status ?? args.paymentStatus;
      const where: Prisma.SaleWhereInput = {
        businessId: ctx.businessId,
        deletedAt: null,
        date: { gte: from, lte: to },
        ...branchFilter(ctx, args.branchId),
        ...(customerId ? { customerId } : {}),
        ...(itemId ? { lines: { some: { itemId } } } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(paymentStatus ? { paymentStatus } : {}),
        ...(args.search
          ? { OR: [{ txnNo: contains(args.search) }, { reference: contains(args.search) }] }
          : {}),
      };
      const [total, rows, agg] = await Promise.all([
        prisma.sale.count({ where }),
        prisma.sale.findMany({
          where,
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          take: args.limit,
          skip: args.offset,
          select: saleSelect,
        }),
        prisma.sale.aggregate({
          // Range totals cover completed sales, or the requested status when filtered.
          where: { ...where, status: args.status ?? "COMPLETED" },
          _sum: { total: true, profit: true, paidAmount: true, taxAmount: true },
          _count: true,
        }),
      ]);
      const [branches, customers] = await Promise.all([
        branchNames(ctx.businessId),
        contactNames(ctx.businessId, rows.map((r) => r.customerId)),
      ]);
      return {
        from, to, total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        totals: {
          completedCount: agg._count,
          total: m(agg._sum.total ?? 0n),
          profit: m(agg._sum.profit ?? 0n),
          paid: m(agg._sum.paidAmount ?? 0n),
          taxCollected: m(agg._sum.taxAmount ?? 0n),
        },
        sales: rows.map((s) => saleOut(s, branches, customers)),
      };
    }),
});

const saleDetail = tool({
  name: "sale_detail",
  title: "Sale detail",
  description: "One sale by id or sale number, with its lines (including the IMEI/serials sold on each line), customer and wallet. Money in currency units.",
  inputSchema: jObj({ id: jStr("Sale id"), saleNo: jStr("Sale number, e.g. the txnNo on the receipt") }),
  outputSchema: jOut({
    id: "string", saleNo: "string", date: "string", total: "number|null",
    wallet: "object|null", lines: "array", serials: "array",
  }),
  schema: z
    .strictObject({
      id: z.string().min(1).max(100).optional(),
      saleNo: z.string().trim().min(1).max(100).optional(),
    })
    .refine((a) => a.id || a.saleNo, { message: "Give id or saleNo" }),
  run: async (ctx, args) => {
    const sale = await prisma.sale.findFirst({
      where: {
        businessId: ctx.businessId,
        deletedAt: null,
        ...branchFilter(ctx),
        ...(args.id ? { id: args.id } : { txnNo: { equals: args.saleNo, mode: "insensitive" as const } }),
      },
      select: {
        ...saleSelect,
        walletId: true,
        lines: {
          select: {
            id: true, quantity: true, unitPrice: true, unitCost: true, lineTotal: true,
            warranty: true, note: true,
            item: { select: { id: true, name: true, sku: true } },
          },
        },
      },
    });
    if (!sale) throw new McpToolError("Sale not found");
    const serials = await prisma.itemSerial.findMany({
      where: { businessId: ctx.businessId, saleId: sale.id, ...branchFilter(ctx) },
      select: {
        imei: true, itemId: true, saleLineId: true, status: true,
        bodyCondition: true, batteryHealth: true, soldAt: true,
      },
      orderBy: { imei: "asc" },
    });
    const serialOut = (x: (typeof serials)[number]) => ({
      imei: x.imei,
      itemId: x.itemId,
      saleLineId: x.saleLineId,
      status: x.status,
      bodyCondition: x.bodyCondition,
      batteryHealth: x.batteryHealth,
      soldAt: iso(x.soldAt),
    });
    const [branches, customers, wallet] = await Promise.all([
      branchNames(ctx.businessId),
      contactNames(ctx.businessId, [sale.customerId]),
      sale.walletId
        ? prisma.wallet.findFirst({
            where: { id: sale.walletId, businessId: ctx.businessId },
            select: { id: true, name: true },
          })
        : null,
    ]);
    return {
      ...saleOut(sale, branches, customers),
      wallet: wallet ? { id: wallet.id, name: wallet.name } : null,
      serials: serials.map(serialOut),
      lines: sale.lines.map((l) => {
        const lineSerials = serials.filter(
          (x) => x.saleLineId === l.id || (!x.saleLineId && x.itemId === l.item.id),
        );
        return {
          id: l.id,
          itemId: l.item.id,
          name: l.item.name,
          sku: l.item.sku,
          quantity: l.quantity,
          unitPrice: m(l.unitPrice),
          unitCost: m(l.unitCost),
          lineTotal: m(l.lineTotal),
          warranty: l.warranty,
          note: l.note,
          imeis: lineSerials.map((x) => x.imei),
          serials: lineSerials.map(serialOut),
        };
      }),
    };
  },
});

const listPurchases = tool({
  name: "list_purchases",
  title: "List purchases",
  description:
    "Stock purchases in a date range (default: last 30 days), newest first, with range totals. Filter by supplier_id, status or payment_status. paymentStatus/paid/balanceDue count money paid to the supplier since on the linked payable, not only at purchase. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
    search: jStr("Match purchase number or reference"),
    supplier_id: jStr("Only purchases from this supplier contact id"),
    supplierId: jStr("Alias of supplier_id"),
    status: { type: "string", enum: ["COMPLETED", "CANCELLED"], description: "Purchase status" },
    payment_status: {
      type: "string", enum: ["PAID", "PARTIAL", "UNPAID"], description: "Payment status",
    },
    paymentStatus: jStr("Alias of payment_status"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    from: "string", to: "string", ...pageOut, totals: "object", purchases: "array",
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg, branchId: branchArg, search: searchArg,
    supplier_id: z.string().min(1).max(100).optional(),
    supplierId: z.string().min(1).max(100).optional(),
    status: z.enum(["COMPLETED", "CANCELLED"]).optional(),
    payment_status: z.enum(["PAID", "PARTIAL", "UNPAID"]).optional(),
    paymentStatus: z.enum(["PAID", "PARTIAL", "UNPAID"]).optional(),
    limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const supplierId = args.supplier_id ?? args.supplierId;
      const paymentStatus = args.payment_status ?? args.paymentStatus;
      const where: Prisma.PurchaseWhereInput = {
        businessId: ctx.businessId,
        deletedAt: null,
        date: { gte: from, lte: to },
        ...branchFilter(ctx, args.branchId),
        ...(supplierId ? { supplierId } : {}),
        ...(args.status ? { status: args.status } : {}),
        // payment_status is NOT a DB filter: Purchase.paymentStatus only
        // reflects payment at purchase, so a purchase whose payable was
        // paid later would stay UNPAID. It is computed below instead.
        ...(args.search
          ? { OR: [{ txnNo: contains(args.search) }, { reference: contains(args.search) }] }
          : {}),
      };
      const all = await withPaymentsSince(ctx.businessId, await prisma.purchase.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        select: {
          id: true, txnNo: true, branchId: true, supplierId: true, date: true,
          subtotal: true, discount: true, total: true, paidAmount: true, payableId: true,
          paymentStatus: true, status: true, line: true, tradeIn: true,
          reference: true, notes: true, createdAt: true,
          _count: { select: { lines: true } },
        },
      }));
      const filtered = paymentStatus ? all.filter((p) => p.paymentStatus === paymentStatus) : all;
      const total = filtered.length;
      const rows = filtered.slice(args.offset, args.offset + args.limit);
      const totalsRows = filtered.filter((p) => p.status === (args.status ?? "COMPLETED"));
      const [branches, suppliers] = await Promise.all([
        branchNames(ctx.businessId),
        contactNames(ctx.businessId, rows.map((r) => r.supplierId)),
      ]);
      return {
        from, to, total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        totals: {
          completedCount: totalsRows.length,
          total: m(totalsRows.reduce((sum, p) => sum + p.total, 0n)),
          paid: m(totalsRows.reduce((sum, p) => sum + p.paidAmount, 0n)),
        },
        purchases: rows.map((p) => ({
          id: p.id,
          purchaseNo: p.txnNo,
          date: p.date,
          branchId: p.branchId,
          branch: branches.get(p.branchId) ?? null,
          supplierId: p.supplierId,
          supplier: p.supplierId ? suppliers.get(p.supplierId) ?? null : null,
          status: p.status,
          paymentStatus: p.paymentStatus,
          purpose: p.line,
          tradeIn: p.tradeIn,
          subtotal: m(p.subtotal),
          discount: m(p.discount),
          total: m(p.total),
          paid: m(p.paidAmount),
          paidAtPurchase: m(p.paidAtPurchase),
          paidSince: m(p.paidSince),
          balanceDue: m(p.total - p.paidAmount),
          lineCount: p._count.lines,
          reference: p.reference,
          notes: p.notes,
          createdAt: iso(p.createdAt),
        })),
      };
    }),
});

const purchaseDetail = tool({
  name: "purchase_detail",
  title: "Purchase detail",
  description:
    "One purchase by id or purchase number, with its lines, the IMEI/serials received on each line, supplier, wallet, and the linked payable (amount still due and due date) when bought on credit. Money in currency units.",
  inputSchema: jObj({
    id: jStr("Purchase id"),
    purchaseNo: jStr("Purchase number, e.g. PUR-000017"),
  }),
  outputSchema: jOut({
    id: "string", purchaseNo: "string", date: "string", total: "number|null",
    balanceDue: "number|null", dueDate: "string|null", payable: "object|null",
    wallet: "object|null", lines: "array", serials: "array",
  }),
  schema: z
    .strictObject({
      id: z.string().min(1).max(100).optional(),
      purchaseNo: z.string().trim().min(1).max(100).optional(),
    })
    .refine((a) => a.id || a.purchaseNo, { message: "Give id or purchaseNo" }),
  run: async (ctx, args) => {
    const purchase = await prisma.purchase.findFirst({
      where: {
        businessId: ctx.businessId,
        deletedAt: null,
        ...branchFilter(ctx),
        ...(args.id
          ? { id: args.id }
          : { txnNo: { equals: args.purchaseNo, mode: "insensitive" as const } }),
      },
      select: {
        id: true, txnNo: true, branchId: true, supplierId: true, date: true,
        subtotal: true, discount: true, total: true, paidAmount: true,
        paymentStatus: true, status: true, line: true, tradeIn: true,
        walletId: true, payableId: true, reference: true, notes: true, createdAt: true,
        lines: {
          select: {
            id: true, quantity: true, unitCost: true, lineTotal: true,
            item: { select: { id: true, name: true, sku: true } },
          },
        },
      },
    });
    if (!purchase) throw new McpToolError("Purchase not found");
    const [paidPurchase] = await withPaymentsSince(ctx.businessId, [purchase]);
    const [branches, suppliers, wallet, payable, serials] = await Promise.all([
      branchNames(ctx.businessId),
      contactNames(ctx.businessId, [purchase.supplierId]),
      purchase.walletId
        ? prisma.wallet.findFirst({
            where: { id: purchase.walletId, businessId: ctx.businessId },
            select: { id: true, name: true },
          })
        : null,
      purchase.payableId
        ? prisma.payable.findFirst({
            where: { id: purchase.payableId, businessId: ctx.businessId, deletedAt: null },
            select: {
              id: true, txnNo: true, originalAmount: true, paidAmount: true,
              remainingAmount: true, currency: true, payableDate: true,
              dueDate: true, status: true,
            },
          })
        : null,
      prisma.itemSerial.findMany({
        where: { businessId: ctx.businessId, purchaseId: purchase.id, ...branchFilter(ctx) },
        select: {
          imei: true, itemId: true, status: true, bodyCondition: true,
          qcGrade: true, batteryHealth: true, cost: true, receivedAt: true,
        },
        orderBy: { imei: "asc" },
      }),
    ]);
    const serialOut = (x: (typeof serials)[number]) => ({
      imei: x.imei,
      itemId: x.itemId,
      status: x.status,
      bodyCondition: x.bodyCondition,
      qcGrade: x.qcGrade,
      batteryHealth: x.batteryHealth,
      cost: m(x.cost),
      receivedAt: iso(x.receivedAt),
    });
    return {
      id: purchase.id,
      purchaseNo: purchase.txnNo,
      date: purchase.date,
      branchId: purchase.branchId,
      branch: branches.get(purchase.branchId) ?? null,
      supplierId: purchase.supplierId,
      supplier: purchase.supplierId ? suppliers.get(purchase.supplierId) ?? null : null,
      status: purchase.status,
      paymentStatus: paidPurchase.paymentStatus,
      purpose: purchase.line,
      tradeIn: purchase.tradeIn,
      subtotal: m(purchase.subtotal),
      discount: m(purchase.discount),
      total: m(purchase.total),
      paid: m(paidPurchase.paidAmount),
      paidAtPurchase: m(paidPurchase.paidAtPurchase),
      paidSince: m(paidPurchase.paidSince),
      balanceDue: m(purchase.total - paidPurchase.paidAmount),
      dueDate: payable?.dueDate ?? null,
      payable: payable
        ? {
            id: payable.id,
            payableNo: payable.txnNo,
            original: m(payable.originalAmount),
            paid: m(payable.paidAmount),
            remaining: m(payable.remainingAmount),
            currency: payable.currency,
            payableDate: payable.payableDate,
            dueDate: payable.dueDate,
            status: payable.status,
          }
        : null,
      wallet: wallet ? { id: wallet.id, name: wallet.name } : null,
      reference: purchase.reference,
      notes: purchase.notes,
      createdAt: iso(purchase.createdAt),
      serials: serials.map(serialOut),
      lines: purchase.lines.map((l) => {
        const lineSerials = serials.filter((x) => x.itemId === l.item.id);
        return {
          id: l.id,
          itemId: l.item.id,
          name: l.item.name,
          sku: l.item.sku,
          quantity: l.quantity,
          unitCost: m(l.unitCost),
          lineTotal: m(l.lineTotal),
          imeis: lineSerials.map((x) => x.imei),
          serials: lineSerials.map(serialOut),
        };
      }),
    };
  },
});

const bestSellingItems = tool({
  name: "best_selling_items",
  title: "Best-selling items",
  description:
    "Items sold in a date range (default: last 30 days) from completed sales, best first by revenue (or by quantity with sort=quantity), with quantity, revenue, cost and profit per item. Paginated with limit/offset over the ranked items. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
    sort: {
      type: "string", enum: ["revenue", "quantity"], default: "revenue",
      description: "Rank by revenue (default) or by quantity sold",
    },
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    from: "string", to: "string", ...pageOut, items: "array",
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg, branchId: branchArg,
    sort: z.enum(["revenue", "quantity"]).default("revenue"),
    limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const lines = await prisma.saleLine.findMany({
        where: {
          sale: {
            businessId: ctx.businessId,
            deletedAt: null,
            status: "COMPLETED",
            date: { gte: from, lte: to },
            ...branchFilter(ctx, args.branchId),
          },
        },
        select: { itemId: true, quantity: true, lineTotal: true, unitCost: true },
      });
      const byItem = new Map<string, { quantity: number; revenue: bigint; cost: bigint }>();
      for (const l of lines) {
        const cur = byItem.get(l.itemId) ?? { quantity: 0, revenue: 0n, cost: 0n };
        cur.quantity += l.quantity;
        cur.revenue += l.lineTotal;
        cur.cost += l.unitCost * BigInt(l.quantity);
        byItem.set(l.itemId, cur);
      }
      const ranked = [...byItem.entries()].sort((a, b) =>
        args.sort === "quantity"
          ? b[1].quantity - a[1].quantity || Number(b[1].revenue - a[1].revenue)
          : Number(b[1].revenue - a[1].revenue) || b[1].quantity - a[1].quantity,
      );
      const page = ranked.slice(args.offset, args.offset + args.limit);
      const items = await prisma.item.findMany({
        where: { businessId: ctx.businessId, id: { in: page.map(([id]) => id) } },
        select: { id: true, name: true, sku: true, currency: true },
      });
      const byId = new Map(items.map((i) => [i.id, i]));
      return {
        from, to,
        total: ranked.length,
        ...pageFields(ranked.length, args.offset, args.limit, page.length),
        items: page.map(([itemId, agg], i) => ({
          rank: args.offset + i + 1,
          itemId,
          name: byId.get(itemId)?.name ?? null,
          sku: byId.get(itemId)?.sku ?? null,
          currency: byId.get(itemId)?.currency ?? null,
          quantity: agg.quantity,
          revenue: m(agg.revenue),
          cost: m(agg.cost),
          profit: m(agg.revenue - agg.cost),
        })),
      };
    }),
});

// ---------- reports ----------

const reportsSummary = tool({
  name: "reports_summary",
  title: "Reports summary",
  description:
    "Profit report for a date range (default: month to date) using the shop's own report rules: sales, service and top-up income, other income, expenses, gross and net profit, income/expense by category, best-selling items (top 15 by revenue) and repair counts. Money in the shop currency, in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default first of this month)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
  }),
  outputSchema: jOut({
    from: "string", to: "string", currency: "string", saleCount: "integer",
    income: "object", grossProfit: "number|null", netProfit: "number|null",
    sections: "array", incomeByCategory: "array", expenseByCategory: "array",
    best_selling_items: "array", purchases: "object", repairs: "object",
  }),
  schema: z.strictObject({ from: dateArg, to: dateArg, branchId: branchArg }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const to = args.to ?? todayBusinessDate();
      const from = args.from ?? `${to.slice(0, 7)}-01`;
      if (from > to) throw new McpToolError("from must not be after to");
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      if (days > 731) throw new McpToolError("Date range too large (max about 2 years)");
      const report = await buildReport(ctx.businessId, from, to, branchIdsOf(ctx, args.branchId));
      const t = report.totals;
      const byAmount = (rows: { label?: string; name?: string; amount: bigint }[]) =>
        rows
          .slice(0, MAX_LIST)
          .map((r) => ({ label: r.label ?? r.name ?? "", amount: m(r.amount) }));
      return {
        from,
        to,
        currency: report.currency,
        saleCount: t.saleCount,
        income: {
          sales: m(t.sales),
          service: m(t.service),
          topup: m(t.topup),
          topupMargin: m(t.topupMargin),
          other: m(t.otherIncome),
          total: m(t.totalIncome),
        },
        // Tax collected on sales: not income, already out of sales/profit above.
        taxCollected: m(t.taxCollected),
        costOfSales: m(t.costOfSales),
        expense: m(t.expense),
        salary: m(t.salary),
        grossProfit: m(t.grossProfit),
        netProfit: m(t.netProfit),
        marginPercent: t.margin.all.percent,
        cashIn: m(t.cashIn),
        cashOut: m(t.cashOut),
        netCash: m(t.netCash),
        sections: report.sections.map((s) => ({
          section: s.section,
          income: byAmount(s.income),
          expense: byAmount(s.expense),
          profit: m(s.profit),
        })),
        incomeByCategory: byAmount(report.incomeByCategory),
        expenseByCategory: report.expenseByCategory
          .slice(0, MAX_LIST)
          .map((r) => ({ label: r.name, amount: m(r.amount), salary: r.salary })),
        best_selling_items: report.salesByItem.slice(0, 15).map((i) => ({
          name: i.name,
          quantity: i.quantity,
          revenue: m(i.revenue),
          cost: m(i.cost),
          profit: m(i.profit),
        })),
        purchases: { count: report.purchases.count, total: m(report.purchases.total) },
        repairs: {
          received: report.repairs.received,
          finished: report.repairs.finished,
          delivered: report.repairs.delivered,
          cancelled: report.repairs.cancelled,
          collected: m(report.repairs.collected),
        },
        topupSales: {
          eload: m(report.topupSales.eload),
          card: m(report.topupSales.topup),
          total: m(report.topupSales.all),
        },
      };
    }),
});

// ---------- repairs & partner jobs ----------

const REPAIR_STATUSES = [
  "RECEIVED", "CHECKING", "IN_PROGRESS", "WAITING_PARTS",
  "DONE", "CANNOT_REPAIR", "DELIVERED", "CANCELLED",
] as const;

const repairSelect = {
  id: true, jobNo: true, branchId: true, customerId: true,
  customerName: true, customerPhone: true, deviceBrand: true,
  deviceModel: true, imei: true, accessories: true, problem: true,
  intakeCondition: true, priority: true, status: true, cannotRepair: true,
  estimatedCost: true, partsCost: true, costItems: true,
  finalCost: true, depositAmount: true, paidAmount: true,
  technicianId: true, technicianName: true, notes: true, receivedAt: true,
  promisedAt: true, completedAt: true, deliveredAt: true,
  serialId: true, laborCost: true, createdAt: true, updatedAt: true,
} as const;

type RepairRow = {
  id: string; jobNo: string; branchId: string; customerId: string | null;
  customerName: string | null; customerPhone: string | null;
  deviceBrand: string; deviceModel: string; imei: string | null;
  accessories: string | null; problem: string; intakeCondition: string | null;
  priority: string; status: string; cannotRepair: boolean;
  estimatedCost: bigint; partsCost: bigint; costItems: unknown;
  finalCost: bigint; depositAmount: bigint; paidAmount: bigint;
  technicianId: string | null; technicianName: string | null;
  notes: string | null; receivedAt: Date; promisedAt: Date | null;
  completedAt: Date | null; deliveredAt: Date | null;
  serialId: string | null; laborCost: bigint; createdAt: Date; updatedAt: Date;
};

function repairOut(r: RepairRow, branches: Map<string, string>) {
  return {
    id: r.id,
    jobNo: r.jobNo,
    branchId: r.branchId,
    branch: branches.get(r.branchId) ?? null,
    customerId: r.customerId,
    customerName: r.customerName,
    customerPhone: r.customerPhone,
    device: `${r.deviceBrand} ${r.deviceModel}`.trim(),
    deviceBrand: r.deviceBrand,
    deviceModel: r.deviceModel,
    imei: r.imei,
    accessories: r.accessories,
    problem: r.problem,
    intakeCondition: r.intakeCondition,
    priority: r.priority,
    status: r.status,
    cannotRepair: r.cannotRepair,
    estimatedCost: m(r.estimatedCost),
    partsCost: m(r.partsCost),
    costItems: (Array.isArray(r.costItems) ? r.costItems : []).map((c) => {
      const line = c as { name?: unknown; amount?: unknown };
      return {
        name: typeof line.name === "string" ? line.name : "",
        amount: ms(typeof line.amount === "string" ? line.amount : null),
      };
    }),
    finalCost: m(r.finalCost),
    deposit: m(r.depositAmount),
    paid: m(r.paidAmount),
    balanceDue: m(r.finalCost > 0n ? r.finalCost - r.paidAmount : 0n),
    technicianId: r.technicianId,
    technician: r.technicianName,
    notes: r.notes,
    receivedAt: iso(r.receivedAt),
    promisedAt: iso(r.promisedAt),
    completedAt: iso(r.completedAt),
    deliveredAt: iso(r.deliveredAt),
    serialId: r.serialId,
    laborCost: m(r.laborCost),
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  };
}

const listRepairs = tool({
  name: "list_repairs",
  title: "List repairs",
  description:
    "Repair jobs, newest first. Filter by status, received date range (from/to), open_only (not delivered or cancelled), technician (name or id), or search job number, customer, phone, IMEI or device. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    status: { type: "string", enum: [...REPAIR_STATUSES], description: "Repair status" },
    from: jDate("Received on/after YYYY-MM-DD"),
    to: jDate("Received on/before YYYY-MM-DD"),
    open_only: jBool("Only open jobs (status not DELIVERED or CANCELLED)"),
    technician: jStr("Technician name (partial match) or technician id"),
    search: jStr("Match job number, customer name/phone, IMEI, brand or model"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, repairs: "array" }),
  schema: z.strictObject({
    status: z.enum(REPAIR_STATUSES).optional(),
    from: dateArg,
    to: dateArg,
    open_only: z.boolean().default(false),
    technician: z.string().trim().min(1).max(200).optional(),
    search: searchArg,
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      if (args.from && args.to && args.from > args.to) {
        throw new McpToolError("from must not be after to");
      }
      const and: Prisma.RepairJobWhereInput[] = [];
      if (args.from || args.to) {
        and.push({
          receivedAt: dateTimeRange(args.from ?? "1970-01-01", args.to ?? todayBusinessDate()),
        });
      }
      if (args.open_only) and.push({ status: { notIn: ["DELIVERED", "CANCELLED"] } });
      if (args.technician) {
        and.push({
          OR: [{ technicianName: contains(args.technician) }, { technicianId: args.technician }],
        });
      }
      if (args.search) {
        and.push({
          OR: [
            { jobNo: contains(args.search) },
            { customerName: contains(args.search) },
            { customerPhone: contains(args.search) },
            { imei: contains(args.search) },
            { deviceBrand: contains(args.search) },
            { deviceModel: contains(args.search) },
          ],
        });
      }
      const where: Prisma.RepairJobWhereInput = {
        businessId: ctx.businessId,
        deletedAt: null,
        ...branchFilter(ctx, args.branchId),
        ...(args.status ? { status: args.status } : {}),
        ...(and.length ? { AND: and } : {}),
      };
      const [total, rows, branches] = await Promise.all([
        prisma.repairJob.count({ where }),
        prisma.repairJob.findMany({
          where,
          orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }],
          take: args.limit,
          skip: args.offset,
          select: repairSelect,
        }),
        branchNames(ctx.businessId),
      ]);
      return {
        total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        repairs: rows.map((r) => repairOut(r, branches)),
      };
    }),
});

const getRepair = tool({
  name: "get_repair",
  title: "Get repair",
  description:
    "One repair job by id or job number, with full detail: device, problem, intake condition, cost lines, deposit/paid/balance, technician and all dates. Money in currency units.",
  inputSchema: jObj({
    id: jStr("Repair job id"),
    jobNo: jStr("Job number as printed on the receipt"),
  }),
  outputSchema: jOut({
    id: "string", jobNo: "string", status: "string",
    finalCost: "number|null", balanceDue: "number|null", costItems: "array",
  }),
  schema: z
    .strictObject({
      id: z.string().min(1).max(100).optional(),
      jobNo: z.string().trim().min(1).max(100).optional(),
    })
    .refine((a) => a.id || a.jobNo, { message: "Give id or jobNo" }),
  run: async (ctx, args) => {
    const repair = await prisma.repairJob.findFirst({
      where: {
        businessId: ctx.businessId,
        deletedAt: null,
        ...branchFilter(ctx),
        ...(args.id
          ? { id: args.id }
          : { jobNo: { equals: args.jobNo, mode: "insensitive" as const } }),
      },
      select: repairSelect,
    });
    if (!repair) throw new McpToolError("Repair job not found");
    const branches = await branchNames(ctx.businessId);
    return repairOut(repair, branches);
  },
});

function partnerJobOut(job: PartnerWorkspaceJob, branchId: string, branch: string | null) {
  // Internal fields are fine to show; portal ids/request ids are not (they key the portal link).
  return {
    no: job.no,
    partner: job.shop,
    branchId,
    branch,
    model: job.model,
    owner: job.owner,
    request: job.request ?? null,
    notes: job.notes ?? null,
    status: job.status,
    work: job.work.map((w) => w.name),
    parts: job.parts.map((p) => ({
      name: p.name,
      amount: dec(p.amount),
      pending: p.pending ?? false,
    })),
    quote: dec(job.quote),
    customerPrice: dec(job.customerPrice),
    approvalRequired: job.approvalRequired,
    approval: job.approval
      ? { method: job.approval.method, contact: job.approval.contact, note: job.approval.note, at: job.approval.at }
      : null,
    technician: job.technician?.name ?? null,
    receivedAt: job.receivedAt,
    deliveredAt: job.deliveredAt ?? null,
    receipt: job.receipt ?? null,
    paidNote: job.paidNote ?? null,
    returnOf: job.returnOf ?? null,
    comments: (job.partnerComments ?? []).map((c) => ({ text: c.text, at: c.at })),
  };
}

const partnerJobs = tool({
  name: "partner_jobs",
  title: "Partner repair jobs",
  description:
    "Partner-shop repair jobs from the partner workspace (e.g. AC, BOBO), across the branches in scope. Optionally one partner by name, and only open (not delivered, not deleted) jobs. Jobs and receipts are paginated with limit/offset. Quotes in currency units; settlement receipts included.",
  inputSchema: jObj({
    partner: jStr("Partner shop name, e.g. AC (case-insensitive)"),
    branchId: jBranch,
    open_only: jBool("Only jobs not yet delivered back (default false)"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    partners: "array", totals: "object", ...pageOut,
    jobs: "array", receiptsTotal: "integer", receipts: "array",
  }),
  schema: z.strictObject({
    partner: z.string().trim().min(1).max(200).optional(),
    branchId: branchArg,
    open_only: z.boolean().default(false),
    limit: limitArg,
    offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const branchIds = branchIdsOf(ctx, args.branchId);
    const branches = await prisma.branch.findMany({
      where: {
        businessId: ctx.businessId,
        active: true,
        ...(branchIds ? { id: { in: branchIds } } : {}),
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    const wanted = args.partner?.toLowerCase();
    const partners: { name: string; contact: string; branchId: string; branch: string }[] = [];
    const jobs: ReturnType<typeof partnerJobOut>[] = [];
    const receipts: object[] = [];
    let dueCount = 0;
    let dueAmount = 0n;
    let waitingPickup = 0;
    let inRepair = 0;
    for (const branch of branches) {
      const ws = await readPartnerWorkspace(ctx.businessId, branch.id);
      for (const p of ws.partners) {
        if (wanted && p.name.toLowerCase() !== wanted) continue;
        partners.push({ name: p.name, contact: p.contact, branchId: branch.id, branch: branch.name });
      }
      const live = ws.jobs.filter(
        (j) => !j.deletedAt && (!wanted || j.shop.toLowerCase() === wanted),
      );
      const totals = partnerSheetTotals(live);
      dueCount += totals.dueCount;
      dueAmount += totals.dueAmount;
      waitingPickup += totals.waitingPickup;
      inRepair += totals.inRepair;
      for (const job of live) {
        if (args.open_only && job.deliveredAt) continue;
        jobs.push(partnerJobOut(job, branch.id, branch.name));
      }
      for (const r of ws.receipts) {
        if (wanted && r.shop.toLowerCase() !== wanted) continue;
        receipts.push({
          id: r.id,
          partner: r.shop,
          branchId: branch.id,
          branch: branch.name,
          wallet: r.wallet,
          amount: ms(r.amount),
          paidAt: r.paidAt,
          lines: r.lines.map((l) => ({
            no: l.no, owner: l.owner, model: l.model, repair: l.repair,
            amount: ms(l.amount), receivedAt: l.receivedAt, deliveredAt: l.deliveredAt,
          })),
        });
      }
    }
    jobs.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const page = jobs.slice(args.offset, args.offset + args.limit);
    const receiptsPage = receipts.slice(args.offset, args.offset + args.limit);
    return {
      partners,
      totals: { dueCount, dueAmount: m(dueAmount), waitingPickup, inRepair },
      total: jobs.length,
      ...pageFields(jobs.length, args.offset, args.limit, page.length),
      jobs: page,
      receiptsTotal: receipts.length,
      receiptsHasMore: args.offset + receiptsPage.length < receipts.length,
      receipts: receiptsPage,
    };
  },
});

// ---------- wallets & billers ----------

const listWallets = tool({
  name: "list_wallets",
  title: "List wallets",
  description: "Wallets (cash, bank, mobile money) with current balances, plus totals per currency over all matching wallets. Wallets with no branch are shared and always included. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    branchId: jBranch, ...jInactive("wallets"), limit: jLimit, offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, totalsByCurrency: "array", wallets: "array" }),
  schema: z.strictObject({
    branchId: branchArg, ...inactiveArg, limit: limitArg, offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const where: Prisma.WalletWhereInput = {
      businessId: ctx.businessId,
      deletedAt: null,
      ...(wantsInactive(args) ? {} : { active: true }),
      ...sharedBranchWhere(ctx, args.branchId),
    };
    const [total, rows, grouped, branches] = await Promise.all([
      prisma.wallet.count({ where }),
      prisma.wallet.findMany({
        where,
        orderBy: { name: "asc" },
        take: args.limit,
        skip: args.offset,
        select: {
          id: true, name: true, code: true, type: true, branchId: true,
          currency: true, openingBalance: true, currentBalance: true,
          minBalance: true, description: true, active: true,
        },
      }),
      prisma.wallet.groupBy({
        by: ["currency"], where, _sum: { currentBalance: true },
      }),
      branchNames(ctx.businessId),
    ]);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      totalsByCurrency: grouped.map((g) => ({
        currency: g.currency, balance: m(g._sum.currentBalance ?? 0n),
      })),
      wallets: rows.map((w) => ({
        id: w.id,
        name: w.name,
        code: w.code,
        type: w.type,
        branchId: w.branchId,
        branch: w.branchId ? branches.get(w.branchId) ?? null : null,
        currency: w.currency,
        balance: m(w.currentBalance),
        openingBalance: m(w.openingBalance),
        minBalance: m(w.minBalance),
        description: w.description,
        active: w.active,
      })),
    };
  },
});

const billerBalances = tool({
  name: "biller_balances",
  title: "Biller balances",
  description:
    "Top-up biller floats (operator credit the shop holds) with current balances, which may be negative when selling on operator credit, plus totals per currency over all matching billers. Billers with no branch are shared and always included. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    branchId: jBranch, ...jInactive("billers"), limit: jLimit, offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, totalsByCurrency: "array", billers: "array" }),
  schema: z.strictObject({
    branchId: branchArg, ...inactiveArg, limit: limitArg, offset: offsetArg,
  }),
  run: async (ctx, args) => {
    const where: Prisma.BillerWhereInput = {
      businessId: ctx.businessId,
      deletedAt: null,
      ...(wantsInactive(args) ? {} : { active: true }),
      ...sharedBranchWhere(ctx, args.branchId),
    };
    const [total, rows, grouped, branches] = await Promise.all([
      prisma.biller.count({ where }),
      prisma.biller.findMany({
        where,
        orderBy: { name: "asc" },
        take: args.limit,
        skip: args.offset,
        select: {
          id: true, name: true, type: true, branchId: true, currency: true,
          openingBalance: true, currentBalance: true,
          sellPercent: true, refillPercent: true, refillMode: true, notes: true,
          active: true,
        },
      }),
      prisma.biller.groupBy({
        by: ["currency"], where, _sum: { currentBalance: true },
      }),
      branchNames(ctx.businessId),
    ]);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      totalsByCurrency: grouped.map((g) => ({
        currency: g.currency, balance: m(g._sum.currentBalance ?? 0n),
      })),
      billers: rows.map((b) => ({
        id: b.id,
        name: b.name,
        type: b.type,
        branchId: b.branchId,
        branch: b.branchId ? branches.get(b.branchId) ?? null : null,
        currency: b.currency,
        balance: m(b.currentBalance),
        openingBalance: m(b.openingBalance),
        sellPercent: b.sellPercent,
        refillPercent: b.refillPercent,
        refillMode: b.refillMode,
        notes: b.notes,
        active: b.active,
      })),
    };
  },
});

const billerAudit = tool({
  name: "biller_audit",
  title: "Biller audit",
  description:
    "Recent biller float movements (top-ups bought, sales, adjustments) with balance before/after, newest first. Default range: last 30 days. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    billerId: jStr("Only this biller"),
    kind: { type: "string", enum: ["TOPUP", "SALE", "ADJUST"], description: "Movement kind" },
    search: jStr("Match transaction number, note, customer phone or biller name"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    from: "string", to: "string", ...pageOut, movements: "array",
  }),
  schema: z.strictObject({
    from: dateArg,
    to: dateArg,
    billerId: z.string().min(1).max(100).optional(),
    kind: z.enum(["TOPUP", "SALE", "ADJUST"]).optional(),
    search: searchArg,
    branchId: branchArg,
    limit: limitArg,
    offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const { rows, total } = await billerAuditList({
        businessId: ctx.businessId,
        branchWhere: branchFilter(ctx, args.branchId),
        from,
        to,
        billerId: args.billerId,
        kind: args.kind,
        q: args.search,
        skip: args.offset,
        take: args.limit,
      });
      return {
        from, to, total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        movements: rows.map((r) => ({
          id: r.id,
          txnNo: r.txnNo,
          billerId: r.billerId,
          biller: r.billerName,
          kind: r.kind,
          faceAmount: ms(r.faceAmount),
          cashAmount: ms(r.cashAmount),
          commission: ms(r.commission),
          profit: ms(r.profit),
          balanceBefore: ms(r.balanceBefore),
          balanceAfter: ms(r.balanceAfter),
          wallet: r.walletName,
          customerPhone: r.customerPhone,
          note: r.note,
          actor: r.actor,
          createdAt: r.createdAt,
          voidedAt: r.voidedAt,
          voidedBy: r.voidedBy,
          voidReason: r.voidReason,
        })),
      };
    }),
});

// ---------- credit, staff, branches, categories ----------

const creditBalances = tool({
  name: "credit_balances",
  title: "Credit balances",
  description:
    "Customers who still owe credit, largest balance first, with open-record count and earliest due date. Paginated with limit/offset (total counts customer+currency groups). Money in currency units.",
  inputSchema: jObj({ branchId: jBranch, limit: jLimit, offset: jOffset }),
  outputSchema: jOut({
    ...pageOut, totalOutstanding: "number|null", openRecords: "integer", customers: "array",
  }),
  schema: z.strictObject({ branchId: branchArg, limit: limitArg, offset: offsetArg }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      deletedAt: null,
      status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] },
      remainingAmount: { gt: 0n },
      ...branchFilter(ctx, args.branchId),
    };
    const [grouped, agg, allGroups] = await Promise.all([
      prisma.receivable.groupBy({
        by: ["customerId", "currency"],
        where,
        _sum: { remainingAmount: true, originalAmount: true, paidAmount: true },
        _count: true,
        _min: { dueDate: true },
        orderBy: { _sum: { remainingAmount: "desc" } },
        take: args.limit,
        skip: args.offset,
      }),
      prisma.receivable.aggregate({ where, _sum: { remainingAmount: true }, _count: true }),
      prisma.receivable.groupBy({ by: ["customerId", "currency"], where }),
    ]);
    const customers = await prisma.contact.findMany({
      where: { businessId: ctx.businessId, id: { in: grouped.map((g) => g.customerId) } },
      select: { id: true, name: true, phone: true, creditLimit: true },
    });
    const byId = new Map(customers.map((c) => [c.id, c]));
    return {
      total: allGroups.length,
      ...pageFields(allGroups.length, args.offset, args.limit, grouped.length),
      totalOutstanding: m(agg._sum.remainingAmount ?? 0n),
      openRecords: agg._count,
      customers: grouped.map((g) => {
        const c = byId.get(g.customerId);
        return {
          customerId: g.customerId,
          customer: c?.name ?? null,
          phone: c?.phone ?? null,
          currency: g.currency,
          outstanding: m(g._sum.remainingAmount ?? 0n),
          original: m(g._sum.originalAmount ?? 0n),
          paid: m(g._sum.paidAmount ?? 0n),
          creditLimit: c ? m(c.creditLimit) : null,
          openRecords: g._count,
          earliestDueDate: g._min.dueDate,
        };
      }),
    };
  },
});

const staffList = tool({
  name: "staff_list",
  title: "Staff list",
  description:
    "Staff members with position and dates. Salary, attendance bonus, deposit, national ID, date of birth, home address, emergency contact and pay account are never returned. Paginated with limit/offset.",
  inputSchema: jObj({
    ...jInactive("staff (who have left)"),
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, staff: "array" }),
  schema: z.strictObject({ ...inactiveArg, limit: limitArg, offset: offsetArg }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      ...(wantsInactive(args) ? {} : { active: true }),
    };
    const [total, rows] = await Promise.all([
      prisma.staff.count({ where }),
      prisma.staff.findMany({
        where,
        orderBy: { name: "asc" },
        take: args.limit,
        skip: args.offset,
        select: {
          id: true, name: true, phone: true, position: true, startDate: true, endDate: true,
          active: true, userId: true, note: true,
        },
      }),
    ]);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      staff: rows.map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        position: s.position,
        startDate: s.startDate,
        endDate: s.endDate,
        active: s.active,
        userId: s.userId,
        note: s.note,
      })),
    };
  },
});

const branches = tool({
  name: "branches",
  title: "Branches",
  description: "Branches of the shop within this token's scope. Paginated with limit/offset.",
  inputSchema: jObj({
    ...jInactive("branches"), limit: jLimit, offset: jOffset,
  }),
  outputSchema: jOut({ ...pageOut, branches: "array" }),
  schema: z.strictObject({ ...inactiveArg, limit: limitArg, offset: offsetArg }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      ...(ctx.branchIds.length ? { id: { in: [...ctx.branchIds] } } : {}),
      ...(wantsInactive(args) ? {} : { active: true }),
    };
    const [total, rows] = await Promise.all([
      prisma.branch.count({ where }),
      prisma.branch.findMany({
        where,
        orderBy: { name: "asc" },
        take: args.limit,
        skip: args.offset,
        select: { id: true, name: true, code: true, address: true, phone: true, active: true },
      }),
    ]);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      branches: rows,
    };
  },
});

const listCategories = tool({
  name: "list_categories",
  title: "List categories",
  description:
    "Item categories (with item counts and parent) plus income/expense categories. limit/offset paginate both lists; totals and hasMore cover both.",
  inputSchema: jObj({ ...jInactive("categories"), limit: jLimit, offset: jOffset }),
  outputSchema: jOut({
    ...pageOut,
    itemCategoriesTotal: "integer", incomeExpenseCategoriesTotal: "integer",
    itemCategories: "array", incomeExpenseCategories: "array",
  }),
  schema: z.strictObject({ ...inactiveArg, limit: limitArg, offset: offsetArg }),
  run: async (ctx, args) => {
    const activeOnly = wantsInactive(args) ? {} : { active: true };
    const itemWhere = { businessId: ctx.businessId, ...activeOnly };
    const ieWhere = { businessId: ctx.businessId, ...activeOnly };
    const [itemTotal, ieTotal, itemCategories, incomeExpenseCategories, allItemCats] =
      await Promise.all([
        prisma.itemCategory.count({ where: itemWhere }),
        prisma.category.count({ where: ieWhere }),
        prisma.itemCategory.findMany({
          where: itemWhere,
          orderBy: { name: "asc" },
          take: args.limit,
          skip: args.offset,
          select: {
            id: true, name: true, parentId: true, active: true,
            _count: { select: { items: { where: { deletedAt: null, active: true } } } },
          },
        }),
        prisma.category.findMany({
          where: ieWhere,
          orderBy: [{ type: "asc" }, { name: "asc" }],
          take: args.limit,
          skip: args.offset,
          select: { id: true, type: true, name: true, systemKey: true, active: true },
        }),
        // Parent names must resolve even when the parent is on another page.
        prisma.itemCategory.findMany({
          where: { businessId: ctx.businessId },
          select: { id: true, name: true },
        }),
      ]);
    const parentName = new Map(allItemCats.map((c) => [c.id, c.name]));
    const total = Math.max(itemTotal, ieTotal);
    const returned = Math.max(itemCategories.length, incomeExpenseCategories.length);
    return {
      total,
      ...pageFields(total, args.offset, args.limit, returned),
      itemCategoriesTotal: itemTotal,
      incomeExpenseCategoriesTotal: ieTotal,
      itemCategories: itemCategories.map((c) => ({
        id: c.id,
        name: c.name,
        parentId: c.parentId,
        parent: c.parentId ? parentName.get(c.parentId) ?? null : null,
        active: c.active,
        itemCount: c._count.items,
      })),
      incomeExpenseCategories,
    };
  },
});

// ---------- income/expense, payables, wallet ledger ----------

const listIncomeExpense = tool({
  name: "list_income_expense",
  title: "List income & expenses",
  description:
    "Income, expense and withdraw entries in a date range (default: last 30 days), newest first. Filter by type, category (id or exact name), status, or search reference/description. Totals cover completed entries in range. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    type: { type: "string", enum: ["INCOME", "EXPENSE", "WITHDRAW"], description: "Entry type" },
    category: jStr("Category id or exact category name"),
    status: { type: "string", enum: ["COMPLETED", "REVERSED"], description: "Entry status" },
    search: jStr("Match entry number, reference or description"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    from: "string", to: "string", ...pageOut, totals: "object", entries: "array",
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg,
    type: z.enum(["INCOME", "EXPENSE", "WITHDRAW"]).optional(),
    category: z.string().trim().min(1).max(200).optional(),
    status: z.enum(["COMPLETED", "REVERSED"]).optional(),
    search: searchArg, branchId: branchArg, limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const and: Prisma.IncomeExpenseWhereInput[] = [];
      if (args.category) {
        and.push({
          OR: [
            { categoryId: args.category },
            { categoryName: { equals: args.category, mode: "insensitive" as const } },
          ],
        });
      }
      if (args.search) {
        and.push({
          OR: [
            { txnNo: contains(args.search) },
            { reference: contains(args.search) },
            { description: contains(args.search) },
          ],
        });
      }
      const where: Prisma.IncomeExpenseWhereInput = {
        businessId: ctx.businessId,
        deletedAt: null,
        date: { gte: from, lte: to },
        ...branchFilter(ctx, args.branchId),
        ...(args.type ? { type: args.type } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(and.length ? { AND: and } : {}),
      };
      const [total, rows, grouped, branches] = await Promise.all([
        prisma.incomeExpense.count({ where }),
        prisma.incomeExpense.findMany({
          where,
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          take: args.limit,
          skip: args.offset,
          select: {
            id: true, txnNo: true, branchId: true, type: true, categoryId: true,
            categoryName: true, amount: true, currency: true, walletId: true,
            date: true, reference: true, description: true, status: true,
            supplierId: true, purchaseId: true, fromPurchaseId: true, createdAt: true,
          },
        }),
        prisma.incomeExpense.groupBy({
          by: ["type"],
          where: { ...where, status: args.status ?? "COMPLETED" },
          _sum: { amount: true },
          _count: true,
        }),
        branchNames(ctx.businessId),
      ]);
      const [wallets, suppliers] = await Promise.all([
        prisma.wallet.findMany({
          where: { businessId: ctx.businessId, id: { in: [...new Set(rows.map((r) => r.walletId))] } },
          select: { id: true, name: true },
        }),
        contactNames(ctx.businessId, rows.map((r) => r.supplierId)),
      ]);
      const walletName = new Map(wallets.map((w) => [w.id, w.name]));
      const byType = new Map(grouped.map((g) => [g.type, g]));
      const totalOf = (t: string) => m(byType.get(t)?._sum.amount ?? 0n);
      return {
        from, to, total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        totals: {
          income: totalOf("INCOME"),
          expense: totalOf("EXPENSE"),
          withdraw: totalOf("WITHDRAW"),
          net: m(
            (byType.get("INCOME")?._sum.amount ?? 0n) -
              (byType.get("EXPENSE")?._sum.amount ?? 0n) -
              (byType.get("WITHDRAW")?._sum.amount ?? 0n),
          ),
        },
        entries: rows.map((r) => ({
          id: r.id,
          entryNo: r.txnNo,
          date: r.date,
          branchId: r.branchId,
          branch: branches.get(r.branchId) ?? null,
          type: r.type,
          categoryId: r.categoryId,
          category: r.categoryName,
          amount: m(r.amount),
          currency: r.currency,
          walletId: r.walletId,
          wallet: walletName.get(r.walletId) ?? null,
          supplierId: r.supplierId,
          supplier: r.supplierId ? suppliers.get(r.supplierId) ?? null : null,
          status: r.status,
          reference: r.reference,
          description: r.description,
          purchaseId: r.purchaseId,
          fromPurchaseId: r.fromPurchaseId,
          createdAt: iso(r.createdAt),
        })),
      };
    }),
});

const DEBT_STATUSES = ["UNPAID", "PARTIAL", "PAID", "OVERDUE", "WRITTEN_OFF", "CANCELLED"] as const;

const listPayables = tool({
  name: "list_payables",
  title: "List payables",
  description:
    "Amounts owed to suppliers, newest first, with original/paid/remaining, due date and status. Filter by supplier_id, status, open_only (not paid/cancelled/written off), payable date range, or search payable number, reference or supplier name. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    supplier_id: jStr("Only payables to this supplier contact id"),
    supplierId: jStr("Alias of supplier_id"),
    status: { type: "string", enum: [...DEBT_STATUSES], description: "Payable status" },
    open_only: jBool("Only open payables (not PAID, CANCELLED or WRITTEN_OFF)"),
    from: jDate("Payable date on/after YYYY-MM-DD"),
    to: jDate("Payable date on/before YYYY-MM-DD"),
    search: jStr("Match payable number, reference or supplier name"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    ...pageOut, totalOutstanding: "number|null", payables: "array",
  }),
  schema: z.strictObject({
    supplier_id: z.string().min(1).max(100).optional(),
    supplierId: z.string().min(1).max(100).optional(),
    status: z.enum(DEBT_STATUSES).optional(),
    open_only: z.boolean().default(false),
    from: dateArg, to: dateArg,
    search: searchArg, branchId: branchArg, limit: limitArg, offset: offsetArg,
  }),
  run: async (ctx, args) => {
    if (args.from && args.to && args.from > args.to) {
      throw new McpToolError("from must not be after to");
    }
    const supplierId = args.supplier_id ?? args.supplierId;
    const and: Prisma.PayableWhereInput[] = [];
    if (args.open_only) and.push({ status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] } });
    if (args.search) {
      and.push({
        OR: [
          { txnNo: contains(args.search) },
          { reference: contains(args.search) },
          { supplier: { name: contains(args.search) } },
        ],
      });
    }
    const where: Prisma.PayableWhereInput = {
      businessId: ctx.businessId,
      deletedAt: null,
      ...branchFilter(ctx, args.branchId),
      ...(supplierId ? { supplierId } : {}),
      ...(args.status ? { status: args.status } : {}),
      ...(args.from || args.to
        ? { payableDate: { ...(args.from ? { gte: args.from } : {}), ...(args.to ? { lte: args.to } : {}) } }
        : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const [total, rows, agg, branches] = await Promise.all([
      prisma.payable.count({ where }),
      prisma.payable.findMany({
        where,
        orderBy: [{ payableDate: "desc" }, { createdAt: "desc" }],
        take: args.limit,
        skip: args.offset,
        select: {
          id: true, txnNo: true, branchId: true, supplierId: true, reference: true,
          originalAmount: true, paidAmount: true, remainingAmount: true,
          currency: true, payableDate: true, dueDate: true, category: true,
          status: true, notes: true, createdAt: true,
          _count: { select: { payments: true } },
        },
      }),
      prisma.payable.aggregate({ where, _sum: { remainingAmount: true } }),
      branchNames(ctx.businessId),
    ]);
    const suppliers = await contactNames(ctx.businessId, rows.map((r) => r.supplierId));
    return {
      total,
      ...pageFields(total, args.offset, args.limit, rows.length),
      totalOutstanding: m(agg._sum.remainingAmount ?? 0n),
      payables: rows.map((r) => ({
        id: r.id,
        payableNo: r.txnNo,
        branchId: r.branchId,
        branch: branches.get(r.branchId) ?? null,
        supplierId: r.supplierId,
        supplier: suppliers.get(r.supplierId) ?? null,
        reference: r.reference,
        original: m(r.originalAmount),
        paid: m(r.paidAmount),
        remaining: m(r.remainingAmount),
        currency: r.currency,
        payableDate: r.payableDate,
        dueDate: r.dueDate,
        category: r.category,
        status: r.status,
        paymentCount: r._count.payments,
        notes: r.notes,
        createdAt: iso(r.createdAt),
      })),
    };
  },
});

const walletLedger = tool({
  name: "wallet_ledger",
  title: "Wallet ledger",
  description:
    "Ledger entries for one wallet in a date range (default: last 30 days), newest first, with direction (DEBIT = money in, CREDIT = money out), signed amount, balance after each entry, and range totals in/out. Paginated with limit/offset. Money in the wallet currency, in currency units.",
  inputSchema: jObj({
    walletId: jStr("Wallet id (from list_wallets)"),
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    direction: { type: "string", enum: ["DEBIT", "CREDIT"], description: "DEBIT money in, CREDIT money out" },
    refType: jStr("Reference type, e.g. INCOME, EXPENSE, TRANSFER_IN, CREDIT_COLLECT, PAYABLE_PAY"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }, ["walletId"]),
  outputSchema: jOut({
    wallet: "object", from: "string", to: "string", ...pageOut,
    totals: "object", entries: "array",
  }),
  schema: z.strictObject({
    walletId: z.string().min(1).max(100),
    from: dateArg, to: dateArg,
    direction: z.enum(["DEBIT", "CREDIT"]).optional(),
    refType: z.string().trim().min(1).max(50).optional(),
    branchId: branchArg, limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const wallet = await prisma.wallet.findFirst({
        where: {
          id: args.walletId,
          businessId: ctx.businessId,
          deletedAt: null,
          ...sharedBranchWhere(ctx),
        },
        select: {
          id: true, name: true, code: true, type: true, branchId: true,
          currency: true, currentBalance: true, active: true,
        },
      });
      if (!wallet) throw new McpToolError("Wallet not found in this token's branches");
      const where: Prisma.WalletLedgerEntryWhereInput = {
        businessId: ctx.businessId,
        walletId: wallet.id,
        createdAt: dateTimeRange(from, to),
        ...sharedBranchWhere(ctx, args.branchId),
        ...(args.direction ? { direction: args.direction } : {}),
        ...(args.refType ? { refType: args.refType } : {}),
      };
      const [total, rows, grouped, branches] = await Promise.all([
        prisma.walletLedgerEntry.count({ where }),
        prisma.walletLedgerEntry.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: args.limit,
          skip: args.offset,
          select: {
            id: true, branchId: true, direction: true, amount: true,
            balanceAfter: true, refType: true, refId: true,
            description: true, createdAt: true,
          },
        }),
        prisma.walletLedgerEntry.groupBy({
          by: ["direction"], where, _sum: { amount: true }, _count: true,
        }),
        branchNames(ctx.businessId),
      ]);
      const byDirection = new Map(grouped.map((g) => [g.direction, g]));
      const moneyIn = byDirection.get("DEBIT")?._sum.amount ?? 0n;
      const moneyOut = byDirection.get("CREDIT")?._sum.amount ?? 0n;
      return {
        wallet: {
          id: wallet.id, name: wallet.name, code: wallet.code, type: wallet.type,
          branchId: wallet.branchId,
          branch: wallet.branchId ? branches.get(wallet.branchId) ?? null : null,
          currency: wallet.currency,
          balance: m(wallet.currentBalance),
          active: wallet.active,
        },
        from, to, total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        totals: { moneyIn: m(moneyIn), moneyOut: m(moneyOut), net: m(moneyIn - moneyOut) },
        entries: rows.map((r) => ({
          id: r.id,
          branchId: r.branchId,
          branch: r.branchId ? branches.get(r.branchId) ?? null : null,
          direction: r.direction,
          amount: m(r.amount),
          signedAmount: m(r.direction === "DEBIT" ? r.amount : -r.amount),
          balanceAfter: m(r.balanceAfter),
          refType: r.refType,
          refId: r.refId,
          description: r.description,
          createdAt: iso(r.createdAt),
        })),
      };
    }),
});

// ---------- IMEI lookup, credit records, audit logs ----------

const lookupImei = tool({
  name: "lookup_imei",
  title: "Look up IMEI / serial",
  description:
    "Find one IMEI or serial number across stock, sales, purchases and repairs: the tracked unit (item, branch, status, condition), the sale it was sold on, the purchase it came in on, and repair jobs carrying that IMEI. Exact match first (spaces ignored), then partial matches.",
  inputSchema: jObj({
    imei: jStr("IMEI or serial number"),
    serial: jStr("Alias of imei"),
  }),
  outputSchema: jOut({
    query: "string", found: "boolean", serials: "array",
    sales: "array", purchases: "array", repairs: "array",
  }),
  schema: z
    .strictObject({
      imei: z.string().trim().min(1).max(100).optional(),
      serial: z.string().trim().min(1).max(100).optional(),
    })
    .refine((a) => a.imei || a.serial, { message: "Give imei (or serial)" }),
  run: async (ctx, args) => {
    const raw = (args.imei ?? args.serial) as string;
    const q = raw.replace(/\s+/g, "");
    const bf = branchFilter(ctx);
    const serialSelect = {
      id: true, imei: true, itemId: true, branchId: true, status: true,
      bodyCondition: true, qcGrade: true, batteryHealth: true, qcNote: true,
      cost: true, repairCost: true, purchaseId: true, saleId: true,
      saleLineId: true, repairJobId: true, notes: true,
      receivedAt: true, soldAt: true,
      item: { select: { id: true, name: true, sku: true } },
    } as const;
    let serials = await prisma.itemSerial.findMany({
      where: {
        businessId: ctx.businessId, ...bf,
        imei: { equals: q, mode: "insensitive" as const },
      },
      select: serialSelect,
      take: MAX_LIST,
    });
    if (!serials.length) {
      serials = await prisma.itemSerial.findMany({
        where: { businessId: ctx.businessId, ...bf, imei: contains(q) },
        select: serialSelect,
        take: MAX_LIST,
        orderBy: { receivedAt: "desc" },
      });
    }
    const saleIds = [...new Set(serials.map((x) => x.saleId).filter((v): v is string => !!v))];
    const purchaseIds = [...new Set(serials.map((x) => x.purchaseId).filter((v): v is string => !!v))];
    const [salesById, noteSales, purchases, repairs, branches] = await Promise.all([
      saleIds.length
        ? prisma.sale.findMany({
            where: { businessId: ctx.businessId, deletedAt: null, id: { in: saleIds }, ...bf },
            select: saleSelect,
          })
        : [],
      // Older sales may carry the IMEI only in the line note.
      prisma.sale.findMany({
        where: {
          businessId: ctx.businessId, deletedAt: null, ...bf,
          lines: { some: { note: contains(q) } },
        },
        select: saleSelect,
        take: 20,
        orderBy: { createdAt: "desc" },
      }),
      purchaseIds.length
        ? prisma.purchase.findMany({
            where: { businessId: ctx.businessId, deletedAt: null, id: { in: purchaseIds }, ...bf },
            select: {
              id: true, txnNo: true, branchId: true, supplierId: true, date: true,
              total: true, paidAmount: true, payableId: true, paymentStatus: true, status: true,
            },
          })
        : [],
      prisma.repairJob.findMany({
        where: {
          businessId: ctx.businessId, deletedAt: null, ...bf,
          OR: [{ imei: contains(q) }, { imei: contains(raw) }],
        },
        select: repairSelect,
        take: MAX_LIST,
        orderBy: { receivedAt: "desc" },
      }),
      branchNames(ctx.businessId),
    ]);
    const paidPurchases = await withPaymentsSince(ctx.businessId, purchases);
    const saleMap = new Map([...salesById, ...noteSales].map((x) => [x.id, x]));
    const sales = [...saleMap.values()];
    const [customers, suppliers] = await Promise.all([
      contactNames(ctx.businessId, sales.map((x) => x.customerId)),
      contactNames(ctx.businessId, purchases.map((x) => x.supplierId)),
    ]);
    return {
      query: raw,
      found: serials.length > 0 || sales.length > 0 || purchases.length > 0 || repairs.length > 0,
      serials: serials.map((x) => ({
        id: x.id,
        imei: x.imei,
        itemId: x.itemId,
        item: x.item.name,
        sku: x.item.sku,
        branchId: x.branchId,
        branch: branches.get(x.branchId) ?? null,
        status: x.status,
        bodyCondition: x.bodyCondition,
        qcGrade: x.qcGrade,
        batteryHealth: x.batteryHealth,
        qcNote: x.qcNote,
        cost: m(x.cost),
        repairCost: m(x.repairCost),
        purchaseId: x.purchaseId,
        saleId: x.saleId,
        saleLineId: x.saleLineId,
        repairJobId: x.repairJobId,
        notes: x.notes,
        receivedAt: iso(x.receivedAt),
        soldAt: iso(x.soldAt),
      })),
      sales: sales.map((x) => saleOut(x, branches, customers)),
      purchases: paidPurchases.map((x) => ({
        id: x.id,
        purchaseNo: x.txnNo,
        date: x.date,
        branchId: x.branchId,
        branch: branches.get(x.branchId) ?? null,
        supplierId: x.supplierId,
        supplier: x.supplierId ? suppliers.get(x.supplierId) ?? null : null,
        status: x.status,
        paymentStatus: x.paymentStatus,
        total: m(x.total),
        paid: m(x.paidAmount),
        paidAtPurchase: m(x.paidAtPurchase),
        paidSince: m(x.paidSince),
        balanceDue: m(x.total - x.paidAmount),
      })),
      repairs: repairs.map((r) => repairOut(r, branches)),
    };
  },
});

const listCreditRecords = tool({
  name: "list_credit_records",
  title: "List credit records",
  description:
    "Individual credit (receivable) records with their ids — the ids collect_credit accepts — newest first. Filter by customer_id, status, open_only, overdue_only, credit date range, or search record number, reference or customer name. Paginated with limit/offset. Money in currency units.",
  inputSchema: jObj({
    customer_id: jStr("Only credit records for this customer/debtor contact id"),
    customerId: jStr("Alias of customer_id"),
    status: { type: "string", enum: [...DEBT_STATUSES], description: "Credit record status" },
    open_only: jBool("Only open records (not PAID, CANCELLED or WRITTEN_OFF)"),
    overdue_only: jBool("Only open records whose due date has passed"),
    from: jDate("Credit date on/after YYYY-MM-DD"),
    to: jDate("Credit date on/before YYYY-MM-DD"),
    search: jStr("Match record number, reference or customer name"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    ...pageOut, totalOutstanding: "number|null", records: "array",
  }),
  schema: z.strictObject({
    customer_id: z.string().min(1).max(100).optional(),
    customerId: z.string().min(1).max(100).optional(),
    status: z.enum(DEBT_STATUSES).optional(),
    open_only: z.boolean().default(false),
    overdue_only: z.boolean().default(false),
    from: dateArg, to: dateArg,
    search: searchArg, branchId: branchArg, limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      if (args.from && args.to && args.from > args.to) {
        throw new McpToolError("from must not be after to");
      }
      const customerId = args.customer_id ?? args.customerId;
      const and: Prisma.ReceivableWhereInput[] = [];
      if (args.open_only || args.overdue_only) {
        and.push({ status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] } });
      }
      if (args.overdue_only) {
        and.push({ dueDate: { not: null, lt: todayBusinessDate() } });
      }
      if (args.search) {
        and.push({
          OR: [
            { txnNo: contains(args.search) },
            { reference: contains(args.search) },
            { customer: { name: contains(args.search) } },
          ],
        });
      }
      const where: Prisma.ReceivableWhereInput = {
        businessId: ctx.businessId,
        deletedAt: null,
        ...branchFilter(ctx, args.branchId),
        ...(customerId ? { customerId } : {}),
        ...(args.status ? { status: args.status } : {}),
        ...(args.from || args.to
          ? { creditDate: { ...(args.from ? { gte: args.from } : {}), ...(args.to ? { lte: args.to } : {}) } }
          : {}),
        ...(and.length ? { AND: and } : {}),
      };
      const [total, rows, agg, branches] = await Promise.all([
        prisma.receivable.count({ where }),
        prisma.receivable.findMany({
          where,
          orderBy: [{ creditDate: "desc" }, { createdAt: "desc" }],
          take: args.limit,
          skip: args.offset,
          select: {
            id: true, txnNo: true, branchId: true, customerId: true, reference: true,
            originalAmount: true, paidAmount: true, remainingAmount: true,
            currency: true, creditDate: true, dueDate: true, agentId: true,
            status: true, notes: true, createdAt: true,
            _count: { select: { payments: true } },
          },
        }),
        prisma.receivable.aggregate({ where, _sum: { remainingAmount: true } }),
        branchNames(ctx.businessId),
      ]);
      const customers = await prisma.contact.findMany({
        where: { businessId: ctx.businessId, id: { in: [...new Set(rows.map((r) => r.customerId))] } },
        select: { id: true, name: true, phone: true, type: true },
      });
      const byId = new Map(customers.map((c) => [c.id, c]));
      const today = todayBusinessDate();
      return {
        total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        totalOutstanding: m(agg._sum.remainingAmount ?? 0n),
        records: rows.map((r) => ({
          id: r.id,
          creditNo: r.txnNo,
          branchId: r.branchId,
          branch: branches.get(r.branchId) ?? null,
          customerId: r.customerId,
          customer: byId.get(r.customerId)?.name ?? null,
          customerPhone: byId.get(r.customerId)?.phone ?? null,
          customerType: byId.get(r.customerId)?.type ?? null,
          reference: r.reference,
          original: m(r.originalAmount),
          paid: m(r.paidAmount),
          remaining: m(r.remainingAmount),
          currency: r.currency,
          creditDate: r.creditDate,
          dueDate: r.dueDate,
          overdue:
            !!r.dueDate && r.dueDate < today &&
            !["PAID", "CANCELLED", "WRITTEN_OFF"].includes(r.status),
          agentId: r.agentId,
          status: r.status,
          paymentCount: r._count.payments,
          notes: r.notes,
          createdAt: iso(r.createdAt),
        })),
      };
    }),
});

const listAuditLogs = tool({
  name: "list_audit_logs",
  title: "List audit logs",
  description:
    "Audit log entries (audit:read or admin scope), newest first, default last 30 days. MCP writes appear as module mcp, action mcp.<tool>, with actor, token, requestId and timestamp. Filter by module/action/resource/user/date. Before/after payloads, IP and user agent are never returned. Paginated limit/offset.",
  scope: "admin",
  fineScope: "audit:read",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    module: jStr("Module, e.g. sale, purchase, wallet, mcp (exact, case-insensitive)"),
    action: jStr("Action, e.g. CREATE, UPDATE, DELETE, LOGIN (exact, case-insensitive)"),
    resource_type: jStr("Resource type the entry acted on"),
    resource_id: jStr("Resource id the entry acted on"),
    user_id: jStr("Only entries by this user id"),
    search: jStr("Match module, action, resource id or reason"),
    branchId: jBranch,
    limit: jLimit,
    offset: jOffset,
  }),
  outputSchema: jOut({
    from: "string", to: "string", ...pageOut, logs: "array",
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg,
    module: z.string().trim().min(1).max(100).optional(),
    action: z.string().trim().min(1).max(100).optional(),
    resource_type: z.string().trim().min(1).max(100).optional(),
    resource_id: z.string().trim().min(1).max(100).optional(),
    user_id: z.string().min(1).max(100).optional(),
    search: searchArg, branchId: branchArg, limit: limitArg, offset: offsetArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const exact = (v: string) => ({ equals: v, mode: "insensitive" as const });
      const and: Prisma.AuditLogWhereInput[] = [sharedBranchWhere(ctx, args.branchId)];
      if (args.search) {
        and.push({
          OR: [
            { module: contains(args.search) },
            { action: contains(args.search) },
            { resourceId: contains(args.search) },
            { reason: contains(args.search) },
          ],
        });
      }
      const where: Prisma.AuditLogWhereInput = {
        businessId: ctx.businessId,
        createdAt: dateTimeRange(from, to),
        ...(args.module ? { module: exact(args.module) } : {}),
        ...(args.action ? { action: exact(args.action) } : {}),
        ...(args.resource_type ? { resourceType: exact(args.resource_type) } : {}),
        ...(args.resource_id ? { resourceId: args.resource_id } : {}),
        ...(args.user_id ? { userId: args.user_id } : {}),
        AND: and,
      };
      const [total, rows, branches] = await Promise.all([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: args.limit,
          skip: args.offset,
          // Deliberately no before/ip/userAgent returned: payloads can hold
          // anything the original write carried. `after` is read only to
          // lift the MCP attribution fields (token/requestId/tool) out of
          // it; the payload itself never leaves the server.
          select: {
            id: true, userId: true, branchId: true, action: true, module: true,
            resourceType: true, resourceId: true, reason: true, createdAt: true,
            after: true,
            user: { select: { name: true } },
          },
        }),
        branchNames(ctx.businessId),
      ]);
      return {
        from, to, total,
        ...pageFields(total, args.offset, args.limit, rows.length),
        logs: rows.map((r) => {
          let meta: Record<string, unknown> = {};
          try { meta = JSON.parse(r.after ?? "{}") as Record<string, unknown>; } catch { meta = {}; }
          const str = (v: unknown) => (typeof v === "string" ? v : null);
          return {
          id: r.id,
          userId: r.userId,
          user: r.user?.name ?? null,
          actor: r.user?.name ?? str(meta.tokenName),
          tool: r.action.startsWith("mcp.") ? r.action.slice(4) : str(meta.tool),
          tokenId: str(meta.tokenId),
          tokenName: str(meta.tokenName),
          requestId: str(meta.requestId),
          branchId: r.branchId,
          branch: r.branchId ? branches.get(r.branchId) ?? null : null,
          action: r.action,
          module: r.module,
          resourceType: r.resourceType,
          resourceId: r.resourceId,
          reason: r.reason,
          createdAt: iso(r.createdAt),
          timestamp: iso(r.createdAt),
          };
        }),
      };
    }),
});

export const readTools: McpToolDef[] = [
  dashboardSummary,
  listItems,
  getItem,
  stockLevels,
  listCustomers,
  listSuppliers,
  salesHistory,
  saleDetail,
  listPurchases,
  purchaseDetail,
  reportsSummary,
  bestSellingItems,
  listRepairs,
  getRepair,
  partnerJobs,
  listWallets,
  walletLedger,
  billerBalances,
  billerAudit,
  listIncomeExpense,
  listPayables,
  lookupImei,
  creditBalances,
  listCreditRecords,
  staffList,
  branches,
  listCategories,
  listAuditLogs,
];
