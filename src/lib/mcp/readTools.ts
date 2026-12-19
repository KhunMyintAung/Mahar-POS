import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, isValidBusinessDate, todayBusinessDate } from "@/lib/dates";
import { inShopZone } from "@/lib/shopZone";
import { partnerSheetTotals, type PartnerWorkspaceJob } from "@/lib/partnerWorkspace";
import { readPartnerWorkspace } from "@/services/partnerWorkspaceService";
import { buildReport } from "@/services/reportService";
import { computeDayExpense, computeDayIncome, computeDaySummary } from "@/services/summaryService";
import { billerAuditList } from "@/services/billerAuditService";
import {
  MAX_LIST,
  McpToolError,
  resolveBranchId,
  type McpContext,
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

/** Run with the shop's timezone active, so "today" and day ranges are the shop's. */
const zoned = <T>(ctx: McpContext, fn: () => Promise<T>): Promise<T> =>
  inShopZone(ctx.businessId, fn);

const limitArg = z.number().int().min(1).max(MAX_LIST).default(50);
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
const jBranch = jStr("Branch id to limit to (must be within this token's branches)");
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

function tool<S extends z.ZodType>(def: {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  schema: S;
  run: (ctx: McpContext, args: z.infer<S>) => Promise<unknown>;
}): McpToolDef {
  return { ...def, scope: "read" } as McpToolDef;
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
            where: { businessId: ctx.businessId, deletedAt: null, active: true, ...bf },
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
            prisma.contact.count({
              where: { businessId: ctx.businessId, deletedAt: null, active: true, type: "CUSTOMER", ...bf },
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
  category: { select: { id: true, name: true } },
  unit: { select: { name: true } },
} as const;

type ItemRow = {
  id: string; name: string; sku: string; barcode: string | null;
  model: string | null; variant: string | null; costPrice: bigint;
  sellingPrice: bigint; currency: string; minStock: number; active: boolean;
  trackStock: boolean; trackSerial: boolean; condition: string | null;
  fitsModel: string | null; batteryHealth: number | null; expiresAt: Date | null;
  description: string | null;
  category: { id: string; name: string } | null;
  unit: { name: string } | null;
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
    "Search the item catalogue by name, SKU, barcode, model or fitted-model tag. Optionally filter by category (id or exact name), branch stock, or low stock only. Prices in currency units; totalStock is summed over the branches in scope.",
  inputSchema: jObj({
    search: jStr("Text to match against name, SKU, barcode, model and tags"),
    category: jStr("Category id or exact category name"),
    branchId: jBranch,
    low_stock_only: jBool("Only items whose stock in scope is below their minimum"),
    include_inactive: jBool("Include deactivated items (default false)"),
    limit: jLimit,
  }),
  schema: z.strictObject({
    search: searchArg,
    category: z.string().trim().min(1).max(200).optional(),
    branchId: branchArg,
    low_stock_only: z.boolean().default(false),
    include_inactive: z.boolean().default(false),
    limit: limitArg,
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
      and.push({
        OR: [
          { categoryId: args.category },
          { category: { name: { equals: args.category, mode: "insensitive" as const } } },
        ],
      });
    }
    const where = {
      businessId: ctx.businessId,
      deletedAt: null,
      ...(args.include_inactive ? {} : { active: true }),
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
      return { total: low.length, items: low.slice(0, args.limit).map((it) => itemOut(it, names)) };
    }
    const [total, rows] = await Promise.all([
      prisma.item.count({ where }),
      prisma.item.findMany({ ...query, take: args.limit }),
    ]);
    return { total, items: rows.map((it) => itemOut(it, names)) };
  },
});

const getItem = tool({
  name: "get_item",
  title: "Get item",
  description:
    "One item by id, SKU or barcode (including extra barcodes), with per-branch stock and in-stock serials/IMEIs for serial-tracked items.",
  inputSchema: jObj(
    { id: jStr("Item id"), code: jStr("SKU or barcode") },
  ),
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
          select: { imei: true, branchId: true, condition: true, batteryHealth: true },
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
        condition: s.condition,
        batteryHealth: s.batteryHealth,
      })),
    };
  },
});

const stockLevels = tool({
  name: "stock_levels",
  title: "Stock levels",
  description:
    "Stock quantity per item per branch, lowest first. Optionally one branch, a search text, or low-stock rows only (quantity below the item minimum).",
  inputSchema: jObj({
    branchId: jBranch,
    search: jStr("Match item name or SKU"),
    low_stock_only: jBool("Only rows below the item's minimum stock"),
    limit: jLimit,
  }),
  schema: z.strictObject({
    branchId: branchArg,
    search: searchArg,
    low_stock_only: z.boolean().default(false),
    limit: limitArg,
  }),
  run: async (ctx, args) => {
    const where = {
      ...branchFilter(ctx, args.branchId),
      item: {
        businessId: ctx.businessId,
        deletedAt: null,
        active: true,
        trackStock: true,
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
      return { total: low.length, levels: low.slice(0, args.limit).map(out) };
    }
    const [total, rows] = await Promise.all([
      prisma.stockLevel.count({ where }),
      prisma.stockLevel.findMany({ ...query, take: args.limit }),
    ]);
    return { total, levels: rows.map(out) };
  },
});

// ---------- contacts ----------

async function listContacts(
  ctx: McpContext,
  type: "CUSTOMER" | "SUPPLIER",
  args: { search?: string; branchId?: string; limit: number },
) {
  const bf = branchFilter(ctx, args.branchId);
  const where = {
    businessId: ctx.businessId,
    deletedAt: null,
    active: true,
    type,
    ...bf,
    ...(args.search
      ? { OR: [{ name: contains(args.search) }, { phone: contains(args.search) }, { telegram: contains(args.search) }] }
      : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.contact.count({ where }),
    prisma.contact.findMany({
      where,
      orderBy: { name: "asc" },
      take: args.limit,
      select: {
        id: true, name: true, phone: true, telegram: true, address: true,
        branchId: true, currency: true, creditLimit: true, notes: true, createdAt: true,
      },
    }),
  ]);
  // Outstanding balance per listed contact (receivables for customers, payables for suppliers).
  const ids = rows.map((r) => r.id);
  const open = { deletedAt: null, status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] }, ...bf };
  const grouped = !ids.length
    ? []
    : type === "CUSTOMER"
      ? await prisma.receivable.groupBy({
          by: ["customerId"],
          where: { businessId: ctx.businessId, customerId: { in: ids }, ...open },
          _sum: { remainingAmount: true },
        }).then((g) => g.map((r) => ({ id: r.customerId, amount: r._sum.remainingAmount ?? 0n })))
      : await prisma.payable.groupBy({
          by: ["supplierId"],
          where: { businessId: ctx.businessId, supplierId: { in: ids }, ...open },
          _sum: { remainingAmount: true },
        }).then((g) => g.map((r) => ({ id: r.supplierId, amount: r._sum.remainingAmount ?? 0n })));
  const outstanding = new Map(grouped.map((g) => [g.id, g.amount]));
  const names = await branchNames(ctx.businessId);
  return {
    total,
    contacts: rows.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      telegram: c.telegram,
      address: c.address,
      branchId: c.branchId,
      branch: c.branchId ? names.get(c.branchId) ?? null : null,
      currency: c.currency,
      creditLimit: m(c.creditLimit),
      outstanding: m(outstanding.get(c.id) ?? 0n),
      notes: c.notes,
      createdAt: iso(c.createdAt),
    })),
  };
}

const contactSchema = z.strictObject({
  search: searchArg,
  branchId: branchArg,
  limit: limitArg,
});
const contactJson = jObj({
  search: jStr("Match name, phone or Telegram"),
  branchId: jBranch,
  limit: jLimit,
});

const listCustomers = tool({
  name: "list_customers",
  title: "List customers",
  description:
    "Customers with contact details, credit limit and how much credit they still owe (outstanding). Money in currency units.",
  inputSchema: contactJson,
  schema: contactSchema,
  run: async (ctx, args) => {
    const { total, contacts } = await listContacts(ctx, "CUSTOMER", args);
    return { total, customers: contacts };
  },
});

const listSuppliers = tool({
  name: "list_suppliers",
  title: "List suppliers",
  description:
    "Suppliers with contact details and how much the shop still owes them (outstanding payables). Money in currency units.",
  inputSchema: contactJson,
  schema: contactSchema,
  run: async (ctx, args) => {
    const { total, contacts } = await listContacts(ctx, "SUPPLIER", args);
    return { total, suppliers: contacts };
  },
});

// ---------- sales & purchases ----------

const saleSelect = {
  id: true, txnNo: true, branchId: true, customerId: true, date: true,
  subtotal: true, discount: true, total: true, paidAmount: true,
  paymentStatus: true, status: true, totalCost: true, profit: true,
  reference: true, notes: true, createdAt: true,
  _count: { select: { lines: true } },
} as const;

type SaleRow = {
  id: string; txnNo: string; branchId: string; customerId: string | null;
  date: string; subtotal: bigint; discount: bigint; total: bigint;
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
    "Sales in a date range (default: last 30 days), newest first, with range totals for completed sales. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
    search: jStr("Match sale number or reference"),
    limit: jLimit,
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg, branchId: branchArg, search: searchArg, limit: limitArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const where = {
        businessId: ctx.businessId,
        deletedAt: null,
        date: { gte: from, lte: to },
        ...branchFilter(ctx, args.branchId),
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
          select: saleSelect,
        }),
        prisma.sale.aggregate({
          where: { ...where, status: "COMPLETED" },
          _sum: { total: true, profit: true, paidAmount: true },
          _count: true,
        }),
      ]);
      const [branches, customers] = await Promise.all([
        branchNames(ctx.businessId),
        contactNames(ctx.businessId, rows.map((r) => r.customerId)),
      ]);
      return {
        from, to, total,
        totals: {
          completedCount: agg._count,
          total: m(agg._sum.total ?? 0n),
          profit: m(agg._sum.profit ?? 0n),
          paid: m(agg._sum.paidAmount ?? 0n),
        },
        sales: rows.map((s) => saleOut(s, branches, customers)),
      };
    }),
});

const saleDetail = tool({
  name: "sale_detail",
  title: "Sale detail",
  description: "One sale by id or sale number, with its lines, customer and wallet. Money in currency units.",
  inputSchema: jObj({ id: jStr("Sale id"), saleNo: jStr("Sale number, e.g. the txnNo on the receipt") }),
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
      lines: sale.lines.map((l) => ({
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
      })),
    };
  },
});

const listPurchases = tool({
  name: "list_purchases",
  title: "List purchases",
  description:
    "Stock purchases in a date range (default: last 30 days), newest first, with range totals. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
    search: jStr("Match purchase number or reference"),
    limit: jLimit,
  }),
  schema: z.strictObject({
    from: dateArg, to: dateArg, branchId: branchArg, search: searchArg, limit: limitArg,
  }),
  run: (ctx, args) =>
    zoned(ctx, async () => {
      const { from, to } = dateRange(args.from, args.to);
      const where = {
        businessId: ctx.businessId,
        deletedAt: null,
        date: { gte: from, lte: to },
        ...branchFilter(ctx, args.branchId),
        ...(args.search
          ? { OR: [{ txnNo: contains(args.search) }, { reference: contains(args.search) }] }
          : {}),
      };
      const [total, rows, agg] = await Promise.all([
        prisma.purchase.count({ where }),
        prisma.purchase.findMany({
          where,
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          take: args.limit,
          select: {
            id: true, txnNo: true, branchId: true, supplierId: true, date: true,
            subtotal: true, discount: true, total: true, paidAmount: true,
            paymentStatus: true, status: true, line: true, tradeIn: true,
            reference: true, notes: true, createdAt: true,
            _count: { select: { lines: true } },
          },
        }),
        prisma.purchase.aggregate({
          where: { ...where, status: "COMPLETED" },
          _sum: { total: true, paidAmount: true },
          _count: true,
        }),
      ]);
      const [branches, suppliers] = await Promise.all([
        branchNames(ctx.businessId),
        contactNames(ctx.businessId, rows.map((r) => r.supplierId)),
      ]);
      return {
        from, to, total,
        totals: {
          completedCount: agg._count,
          total: m(agg._sum.total ?? 0n),
          paid: m(agg._sum.paidAmount ?? 0n),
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
          balanceDue: m(p.total - p.paidAmount),
          lineCount: p._count.lines,
          reference: p.reference,
          notes: p.notes,
          createdAt: iso(p.createdAt),
        })),
      };
    }),
});

// ---------- reports ----------

const reportsSummary = tool({
  name: "reports_summary",
  title: "Reports summary",
  description:
    "Profit report for a date range (default: month to date) using the shop's own report rules: sales, service and top-up income, other income, expenses, gross and net profit, income/expense by category, repair counts. Money in the shop currency, in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default first of this month)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    branchId: jBranch,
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

const listRepairs = tool({
  name: "list_repairs",
  title: "List repairs",
  description:
    "Repair jobs, newest first. Filter by status or search job number, customer, phone, IMEI or device. Money in currency units.",
  inputSchema: jObj({
    status: { type: "string", enum: [...REPAIR_STATUSES], description: "Repair status" },
    search: jStr("Match job number, customer name/phone, IMEI, brand or model"),
    branchId: jBranch,
    limit: jLimit,
  }),
  schema: z.strictObject({
    status: z.enum(REPAIR_STATUSES).optional(),
    search: searchArg,
    branchId: branchArg,
    limit: limitArg,
  }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      deletedAt: null,
      ...branchFilter(ctx, args.branchId),
      ...(args.status ? { status: args.status } : {}),
      ...(args.search
        ? {
            OR: [
              { jobNo: contains(args.search) },
              { customerName: contains(args.search) },
              { customerPhone: contains(args.search) },
              { imei: contains(args.search) },
              { deviceBrand: contains(args.search) },
              { deviceModel: contains(args.search) },
            ],
          }
        : {}),
    };
    const [total, rows, branches] = await Promise.all([
      prisma.repairJob.count({ where }),
      prisma.repairJob.findMany({
        where,
        orderBy: { receivedAt: "desc" },
        take: args.limit,
        select: {
          id: true, jobNo: true, branchId: true, customerId: true,
          customerName: true, customerPhone: true, deviceBrand: true,
          deviceModel: true, imei: true, accessories: true, problem: true,
          priority: true, status: true, cannotRepair: true,
          estimatedCost: true, partsCost: true, costItems: true,
          finalCost: true, depositAmount: true, paidAmount: true,
          technicianName: true, notes: true, receivedAt: true,
          promisedAt: true, completedAt: true, deliveredAt: true,
        },
      }),
      branchNames(ctx.businessId),
    ]);
    return {
      total,
      repairs: rows.map((r) => ({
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
        technician: r.technicianName,
        notes: r.notes,
        receivedAt: iso(r.receivedAt),
        promisedAt: iso(r.promisedAt),
        completedAt: iso(r.completedAt),
        deliveredAt: iso(r.deliveredAt),
      })),
    };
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
    "Partner-shop repair jobs from the partner workspace (e.g. AC, BOBO), across the branches in scope. Optionally one partner by name, and only open (not delivered, not deleted) jobs. Quotes in currency units; settlement receipts included.",
  inputSchema: jObj({
    partner: jStr("Partner shop name, e.g. AC (case-insensitive)"),
    branchId: jBranch,
    open_only: jBool("Only jobs not yet delivered back (default false)"),
    limit: jLimit,
  }),
  schema: z.strictObject({
    partner: z.string().trim().min(1).max(200).optional(),
    branchId: branchArg,
    open_only: z.boolean().default(false),
    limit: limitArg,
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
    return {
      partners,
      totals: { dueCount, dueAmount: m(dueAmount), waitingPickup, inRepair },
      total: jobs.length,
      jobs: jobs.slice(0, args.limit),
      receipts: receipts.slice(0, args.limit),
    };
  },
});

// ---------- wallets & billers ----------

const listWallets = tool({
  name: "list_wallets",
  title: "List wallets",
  description: "Wallets (cash, bank, mobile money) with current balances, plus totals per currency. Money in currency units.",
  inputSchema: jObj({ branchId: jBranch, limit: jLimit }),
  schema: z.strictObject({ branchId: branchArg, limit: limitArg }),
  run: async (ctx, args) => {
    const rows = await prisma.wallet.findMany({
      where: { businessId: ctx.businessId, deletedAt: null, active: true, ...branchFilter(ctx, args.branchId) },
      orderBy: { name: "asc" },
      take: args.limit,
      select: {
        id: true, name: true, code: true, type: true, branchId: true,
        currency: true, openingBalance: true, currentBalance: true,
        minBalance: true, description: true,
      },
    });
    const branches = await branchNames(ctx.businessId);
    const totals = new Map<string, bigint>();
    for (const w of rows) totals.set(w.currency, (totals.get(w.currency) ?? 0n) + w.currentBalance);
    return {
      total: rows.length,
      totalsByCurrency: [...totals].map(([currency, amount]) => ({ currency, balance: m(amount) })),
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
      })),
    };
  },
});

const billerBalances = tool({
  name: "biller_balances",
  title: "Biller balances",
  description:
    "Top-up biller floats (operator credit the shop holds) with current balances, which may be negative when selling on operator credit. Money in currency units.",
  inputSchema: jObj({ branchId: jBranch, limit: jLimit }),
  schema: z.strictObject({ branchId: branchArg, limit: limitArg }),
  run: async (ctx, args) => {
    const rows = await prisma.biller.findMany({
      where: { businessId: ctx.businessId, deletedAt: null, active: true, ...branchFilter(ctx, args.branchId) },
      orderBy: { name: "asc" },
      take: args.limit,
      select: {
        id: true, name: true, type: true, branchId: true, currency: true,
        openingBalance: true, currentBalance: true,
        sellPercent: true, refillPercent: true, refillMode: true, notes: true,
      },
    });
    const branches = await branchNames(ctx.businessId);
    const totals = new Map<string, bigint>();
    for (const b of rows) totals.set(b.currency, (totals.get(b.currency) ?? 0n) + b.currentBalance);
    return {
      total: rows.length,
      totalsByCurrency: [...totals].map(([currency, amount]) => ({ currency, balance: m(amount) })),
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
      })),
    };
  },
});

const billerAudit = tool({
  name: "biller_audit",
  title: "Biller audit",
  description:
    "Recent biller float movements (top-ups bought, sales, adjustments) with balance before/after, newest first. Default range: last 30 days. Money in currency units.",
  inputSchema: jObj({
    from: jDate("Start date YYYY-MM-DD (default 29 days before to)"),
    to: jDate("End date YYYY-MM-DD (default today)"),
    billerId: jStr("Only this biller"),
    kind: { type: "string", enum: ["TOPUP", "SALE", "ADJUST"], description: "Movement kind" },
    search: jStr("Match transaction number, note, customer phone or biller name"),
    branchId: jBranch,
    limit: jLimit,
  }),
  schema: z.strictObject({
    from: dateArg,
    to: dateArg,
    billerId: z.string().min(1).max(100).optional(),
    kind: z.enum(["TOPUP", "SALE", "ADJUST"]).optional(),
    search: searchArg,
    branchId: branchArg,
    limit: limitArg,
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
        skip: 0,
        take: args.limit,
      });
      return {
        from, to, total,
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
    "Customers who still owe credit, largest balance first, with open-record count and earliest due date. Money in currency units.",
  inputSchema: jObj({ branchId: jBranch, limit: jLimit }),
  schema: z.strictObject({ branchId: branchArg, limit: limitArg }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      deletedAt: null,
      status: { notIn: ["PAID", "CANCELLED", "WRITTEN_OFF"] },
      remainingAmount: { gt: 0n },
      ...branchFilter(ctx, args.branchId),
    };
    const [grouped, agg] = await Promise.all([
      prisma.receivable.groupBy({
        by: ["customerId", "currency"],
        where,
        _sum: { remainingAmount: true, originalAmount: true, paidAmount: true },
        _count: true,
        _min: { dueDate: true },
        orderBy: { _sum: { remainingAmount: "desc" } },
        take: args.limit,
      }),
      prisma.receivable.aggregate({ where, _sum: { remainingAmount: true }, _count: true }),
    ]);
    const customers = await prisma.contact.findMany({
      where: { businessId: ctx.businessId, id: { in: grouped.map((g) => g.customerId) } },
      select: { id: true, name: true, phone: true, creditLimit: true },
    });
    const byId = new Map(customers.map((c) => [c.id, c]));
    return {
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
    "Staff members with position, salary and dates. National ID, date of birth, home address, emergency contact and pay account are never returned. Money in currency units.",
  inputSchema: jObj({
    include_inactive: jBool("Include staff who have left (default false)"),
    limit: jLimit,
  }),
  schema: z.strictObject({ include_inactive: z.boolean().default(false), limit: limitArg }),
  run: async (ctx, args) => {
    const where = {
      businessId: ctx.businessId,
      ...(args.include_inactive ? {} : { active: true }),
    };
    const [total, rows] = await Promise.all([
      prisma.staff.count({ where }),
      prisma.staff.findMany({
        where,
        orderBy: { name: "asc" },
        take: args.limit,
        select: {
          id: true, name: true, phone: true, position: true, salary: true,
          attendanceBonus: true, deposit: true, startDate: true, endDate: true,
          active: true, userId: true, note: true,
        },
      }),
    ]);
    return {
      total,
      staff: rows.map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        position: s.position,
        salary: m(s.salary),
        attendanceBonus: m(s.attendanceBonus),
        deposit: m(s.deposit),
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
  description: "Branches of the shop within this token's scope.",
  inputSchema: jObj({ include_inactive: jBool("Include deactivated branches (default false)") }),
  schema: z.strictObject({ include_inactive: z.boolean().default(false) }),
  run: async (ctx, args) => {
    const rows = await prisma.branch.findMany({
      where: {
        businessId: ctx.businessId,
        ...(ctx.branchIds.length ? { id: { in: [...ctx.branchIds] } } : {}),
        ...(args.include_inactive ? {} : { active: true }),
      },
      orderBy: { name: "asc" },
      take: MAX_LIST,
      select: { id: true, name: true, code: true, address: true, phone: true, active: true },
    });
    return { total: rows.length, branches: rows };
  },
});

const listCategories = tool({
  name: "list_categories",
  title: "List categories",
  description:
    "Item categories (with item counts and parent) plus income/expense categories.",
  inputSchema: jObj({ limit: jLimit }),
  schema: z.strictObject({ limit: limitArg }),
  run: async (ctx, args) => {
    const [itemCategories, incomeExpenseCategories] = await Promise.all([
      prisma.itemCategory.findMany({
        where: { businessId: ctx.businessId, active: true },
        orderBy: { name: "asc" },
        take: args.limit,
        select: {
          id: true, name: true, parentId: true,
          _count: { select: { items: { where: { deletedAt: null, active: true } } } },
        },
      }),
      prisma.category.findMany({
        where: { businessId: ctx.businessId, active: true },
        orderBy: [{ type: "asc" }, { name: "asc" }],
        take: args.limit,
        select: { id: true, type: true, name: true, systemKey: true },
      }),
    ]);
    const parentName = new Map(itemCategories.map((c) => [c.id, c.name]));
    return {
      itemCategories: itemCategories.map((c) => ({
        id: c.id,
        name: c.name,
        parentId: c.parentId,
        parent: c.parentId ? parentName.get(c.parentId) ?? null : null,
        itemCount: c._count.items,
      })),
      incomeExpenseCategories,
    };
  },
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
  reportsSummary,
  listRepairs,
  partnerJobs,
  listWallets,
  billerBalances,
  billerAudit,
  listPurchases,
  creditBalances,
  staffList,
  branches,
  listCategories,
];
