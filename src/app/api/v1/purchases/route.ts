import { z } from "zod";
import { withAuth, json, parseBody, pagination, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { EXPIRY_FORMAT_ERROR, EXPIRY_PATTERN, expiryDate } from "@/lib/expiry";
import { branchScope, can } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { categoryLabel } from "@/lib/categoryTree";
import { addItemCategoryPresets, isSecondHandPhone } from "@/lib/itemCategoryPresets";
import { generateSku } from "@/lib/sku";
import { assertBranchAccess } from "@/lib/tenant";
import { toMinor } from "@/lib/money";
import { createPurchase } from "@/services/posService";
import { todayBusinessDate, isValidBusinessDate } from "@/lib/dates";
import { withPaymentsSince } from "@/lib/purchasePaid";
import { clientRefSchema, isDuplicateAttempt, priorAttempt, recordAttempt } from "@/lib/idempotency";

export const GET = withAuth("purchase.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const { skip, take, page, pageSize } = pagination(req, 50);
  // A search (voucher no such as PUR-000011, reference, supplier or item)
  // looks across every day: no date is applied here, so an old voucher is
  // found and its voucher can be opened from the result.
  const query = sp.get("q")?.trim().slice(0, 160);
  const match = query ? { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const } : null;
  const matchingSuppliers = match ? await prisma.contact.findMany({
    where: { businessId: user.businessId, name: match },
    select: { id: true },
  }) : [];
  const where = {
    businessId: user.businessId,
    deletedAt: null,
    ...branchScope(user),
    ...(sp.get("status") ? { status: sp.get("status")! } : {}),
    ...(match ? { OR: [
      { txnNo: match },
      { reference: match },
      { supplierId: { in: matchingSuppliers.map(({ id }) => id) } },
      { lines: { some: { item: { name: match } } } },
    ] } : {}),
  };
  const [purchases, total, agg] = await Promise.all([
    prisma.purchase.findMany({
      where,
      include: { lines: { include: { item: { select: { name: true, sku: true } } } } },
      orderBy: { createdAt: "desc" },
      skip, take,
    }),
    prisma.purchase.count({ where }),
    prisma.purchase.aggregate({ where: { ...where, status: "COMPLETED" }, _sum: { total: true } }),
  ]);
  // Supplier names, the expense each purchase was recorded as (Sale or Service)
  // and what has been paid since: all read off the page of purchases, none
  // waiting on another.
  const supplierIds = [...new Set(purchases.map((p) => p.supplierId).filter(Boolean))] as string[];
  const [suppliers, expenses, serviceCat, paidLater, withPaid] = await Promise.all([
    prisma.contact.findMany({
      where: { id: { in: supplierIds }, businessId: user.businessId },
      select: { id: true, name: true },
    }),
    prisma.incomeExpense.findMany({
      where: { businessId: user.businessId, status: "COMPLETED", purchaseId: { in: purchases.map((p) => p.id) } },
      select: { purchaseId: true, categoryId: true },
    }),
    prisma.category.findFirst({ where: { businessId: user.businessId, type: "EXPENSE", systemKey: "DAILY_SERVICE" }, select: { id: true } }),
    // The part of each purchase already in expense: at purchase, and with each payment since.
    prisma.incomeExpense.groupBy({
      by: ["fromPurchaseId"],
      where: { businessId: user.businessId, status: "COMPLETED", fromPurchaseId: { in: purchases.map((p) => p.id) } },
      _sum: { amount: true },
    }),
    withPaymentsSince(user.businessId, purchases),
  ]);
  const byId = new Map(suppliers.map((s) => [s.id, s.name]));
  const laterOf = new Map(paidLater.map((g) => [g.fromPurchaseId, g._sum.amount ?? 0n]));
  const lineOf = new Map(expenses.map((e) => [e.purchaseId, serviceCat && e.categoryId === serviceCat.id ? "SERVICE" : "SALE"]));
  return json({
    purchases: withPaid.map((p) => ({ ...p, supplierName: p.supplierId ? byId.get(p.supplierId) : undefined, expenseLine: lineOf.get(p.id) ?? (laterOf.has(p.id) ? (p.line === "SERVICE" ? "SERVICE" : "SALE") : null), line: p.line ?? null })),
    total, page, pageSize,
    totalAmount: agg._sum.total ?? 0n,
  });
});

const lineSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPrice: z.string().min(1),
  imeis: z.array(z.string().trim().max(40)).max(500).optional(),
  /** Best before on this delivery (YYYY-MM-DD); it becomes the item's expiry date. */
  expiresAt: z.string().regex(EXPIRY_PATTERN, EXPIRY_FORMAT_ERROR).optional(),
});

const schema = z.object({
  branchId: z.string().min(1),
  supplierId: z.string().optional(),
  // Accepted for compatibility but never stored as-is: createPurchase records
  // the purchase on today (shop time), so it cannot land on a previous day.
  date: z.string().refine(isValidBusinessDate).default(todayBusinessDate),
  lines: z.array(lineSchema),
  newTradeInPhone: z.object({
    name: z.string().trim().min(1).max(140),
    sellingPrice: z.string().min(1),
    unitPrice: z.string().min(1),
    imei: z.string().trim().min(1).max(40),
  }).optional(),
  discount: z.string().default("0"),
  paidAmount: z.string().default("0"),
  walletId: z.string().optional(),
  /** What it was bought for: decides the expense (Daily Sale or Daily Service). */
  line: z.enum(["SALE", "SERVICE"]).optional(),
  dueDate: z.string().optional(),
  reference: z.string().optional(),
  notes: z.string().optional(),
  /** A second-hand phone bought from a customer: it waits for QC before it is in stock. */
  tradeIn: z.boolean().optional(),
  /** Who sold it, for a trade-in: found by phone (or name) among contacts, or added. */
  seller: z.object({ name: z.string().trim().min(1).max(120), phone: z.string().trim().max(40).optional() }).optional(),
  // The form's id for this attempt: a double tap / retry records it once.
  clientRef: clientRefSchema,
}).refine((body) => body.newTradeInPhone ? body.tradeIn && !body.lines.length : body.lines.length > 0, "Choose the phone model");

export const POST = withAuth("purchase.create", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  await assertBranchAccess(user, body.branchId);
  const alreadyMade = async () => {
    const prior = await priorAttempt("purchase.create", user.businessId, body.clientRef);
    if (!prior?.refId) return null;
    const done = await prisma.purchase.findFirst({ where: { id: prior.refId, businessId: user.businessId } });
    return done && json({ ...done, duplicate: true });
  };
  const replay = await alreadyMade();
  if (replay) return replay;

  if (body.tradeIn && !body.supplierId && !body.seller) throw new ApiError(422, "Enter the seller's name");
  if (body.newTradeInPhone && !can(user, "item.manage")) throw new ApiError(403, "You do not have permission to create items");

  let purchase;
  try {
  purchase = await prisma.$transaction(async (tx) => {
    let supplierId = body.supplierId;
    if (body.tradeIn && !supplierId && body.seller) {
      const phone = body.seller.phone || undefined;
      const found = await tx.contact.findFirst({
        where: { businessId: user.businessId, deletedAt: null, ...(phone ? { phone } : { name: body.seller.name, phone: null }) },
        select: { id: true },
      });
      supplierId = found?.id ?? (await tx.contact.create({
        data: { businessId: user.businessId, name: body.seller.name, phone, type: "CUSTOMER", notes: "Sold a phone to the shop (trade-in)" },
        select: { id: true },
      })).id;
    }
    let lines = body.lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitPrice: toMinor(l.unitPrice), imeis: l.imeis }));
    if (body.tradeIn) {
      const businessId = user.businessId;
      const categories = () => tx.itemCategory.findMany({
        where: { businessId }, select: { id: true, parentId: true, name: true, active: true },
      });
      let categoryRows = await categories();
      let byId = new Map(categoryRows.map((row) => [row.id, row]));
      const usedCategory = (id: string | null) => Boolean(id && byId.get(id)?.active && isSecondHandPhone(categoryLabel(id, byId)));
      if (body.newTradeInPhone) {
        const phone = body.newTradeInPhone;
        let category = categoryRows.find((row) => row.name.toLowerCase() === "second" && usedCategory(row.id))
          ?? categoryRows.find((row) => usedCategory(row.id));
        if (!category) {
          await addItemCategoryPresets(tx, businessId, ["Phone"]);
          categoryRows = await categories();
          byId = new Map(categoryRows.map((row) => [row.id, row]));
          category = categoryRows.find((row) => row.name.toLowerCase() === "second" && usedCategory(row.id));
        }
        if (!category) throw new ApiError(422, "Choose an item in the second-hand phone category");
        const sku = await generateSku(phone.name, async (sku) => Boolean(await tx.item.findUnique({
          where: { businessId_sku: { businessId, sku } }, select: { id: true },
        })));
        const item = await tx.item.create({
          data: {
            businessId, name: phone.name, sku, categoryId: category.id, trackSerial: true,
            sellingPrice: toMinor(phone.sellingPrice), condition: "Second-hand",
          },
          select: { id: true },
        });
        await audit(tx, { businessId, userId: user.id, action: "CREATE", module: "item", resourceType: "Item", resourceId: item.id, after: { name: phone.name, sku } });
        lines = [{ itemId: item.id, quantity: 1, unitPrice: toMinor(phone.unitPrice), imeis: [phone.imei] }];
      } else {
        const ids = [...new Set(lines.map((line) => line.itemId))];
        const items = await tx.item.findMany({
          where: { businessId, id: { in: ids }, deletedAt: null, active: true, trackSerial: true },
          select: { categoryId: true },
        });
        if (items.length !== ids.length || items.some((item) => !usedCategory(item.categoryId))) {
          throw new ApiError(422, "Choose an item in the second-hand phone category");
        }
      }
    }
    const created = await createPurchase(tx, {
      businessId: user.businessId,
      branchId: body.branchId,
      userId: user.id,
      date: body.date,
      supplierId,
      tradeIn: body.tradeIn,
      lines,
      discount: toMinor(body.discount),
      paidAmount: toMinor(body.paidAmount),
      walletId: body.walletId,
      dueDate: body.dueDate,
      line: body.line,
      reference: body.reference,
      notes: body.notes,
    });
    // A new delivery brings its own best-before date, which is the one now on the shelf.
    for (const l of body.lines) {
      const expiresAt = expiryDate(l.expiresAt);
      if (expiresAt) await tx.item.updateMany({ where: { id: l.itemId, businessId: user.businessId }, data: { expiresAt } });
    }
    await recordAttempt(tx, "purchase.create", user.businessId, body.clientRef, created.id);
    return created;
  });
  } catch (error) {
    if (body.clientRef && isDuplicateAttempt(error)) {
      const replay = await alreadyMade();
      if (replay) return replay;
    }
    throw error;
  }
  return json(purchase, { status: 201 });
});
