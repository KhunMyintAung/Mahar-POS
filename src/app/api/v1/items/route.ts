import { z } from "zod";
import { withAuth, json, parseBody, ApiError, pagination } from "@/lib/api";
import { branchScope } from "@/lib/auth";
import { canSeeCost } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { generateSku } from "@/lib/sku";
import { audit } from "@/lib/audit";
import { correctProductName } from "@/lib/autoCorrect";
import { ancestorPath, type CategoryNode } from "@/lib/categoryTree";
import { loadModuleAccess } from "@/lib/moduleAccess";
import { isPhoneShop } from "@/lib/modules";
import { EXPIRY_FORMAT_ERROR, EXPIRY_PATTERN, expiryDate } from "@/lib/expiry";
import { itemTextSearch } from "@/lib/itemMaster";
import { assertBarcodeFree, setExtraBarcodes, setModelTags, withAliases } from "@/services/itemAliasService";
import { moveStock } from "@/services/stockService";

export const GET = withAuth("item.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const { skip, take, page, pageSize } = pagination(req, 100);
  const seeCost = canSeeCost(user.permissions);
  const showLatest = seeCost && sp.get("latestPurchasePrice") === "1";
  const where = {
    businessId: user.businessId,
    deletedAt: null,
    // Word by word, in any order: "realme c15" finds "Oppo A15/A16k/Realme C12/C15/C11".
    // "note9" also as "note 9", and "Realme 8 Pro" finds the item tagged with that phone.
    ...(sp.get("q")?.trim() ? itemTextSearch(sp.get("q")!) : {}),
    ...(sp.get("categoryId") ? { categoryId: sp.get("categoryId")! } : {}),
    ...(sp.get("active") === "1" ? { active: true } : {}),
  };
  const [items, total, catRows] = await Promise.all([
    prisma.item.findMany({
      where,
      include: {
        category: { select: { name: true, parentId: true } },
        unit: { select: { name: true } },
        // Only what the screens read of a level: which branch, how many.
        stockLevels: { select: { branchId: true, quantity: true } },
        barcodes: { select: { code: true }, orderBy: { code: "asc" as const } },
        // In-stock phone units, so a label prints one IMEI barcode per phone.
        serials: {
          where: { businessId: user.businessId, status: "IN_STOCK", ...branchScope(user) },
          select: { imei: true },
          orderBy: { imei: "asc" as const },
        },
        modelTags: { select: { name: true }, orderBy: { name: "asc" as const } },
        purchaseLines: showLatest ? {
          where: { purchase: { businessId: user.businessId, status: "COMPLETED", deletedAt: null, ...branchScope(user) } },
          orderBy: [{ purchase: { date: "desc" } }, { purchase: { createdAt: "desc" } }, { id: "desc" }],
          select: { unitCost: true },
          take: 1,
        } : false,
      },
      // Newest first: what was just added is what the shop is looking for.
      orderBy: [{ createdAt: "desc" }, { name: "asc" }],
      skip, take,
    }),
    prisma.item.count({ where }),
    // The category tree, for the whole path below (Phone › Second › iPhone), so a
    // brand filed under Second is still a second-hand phone at the till. It waits
    // on nothing above, so it is read alongside rather than after.
    prisma.itemCategory.findMany({
      where: { businessId: user.businessId },
      select: { id: true, name: true, parentId: true },
    }),
  ]);
  const catById = new Map<string, CategoryNode>(catRows.map((c) => [c.id, c]));
  const withParent = items.map((it) => (it.category
    ? { ...it, category: { ...it.category, parentName: ancestorPath(it.category.parentId, catById) } }
    : it));
  // A cashier or technician gets 0 for the cost price: the page shows "—" for them.
  const shown = withParent.map(({ purchaseLines, serials, ...rest }) => {
    const item = { ...withAliases(rest), imeis: serials.map((s) => s.imei) };
    if (!seeCost) return { ...item, costPrice: 0n };
    return showLatest ? { ...item, latestPurchasePrice: purchaseLines?.[0]?.unitCost ?? null } : item;
  });
  return json({ items: shown, total, page, pageSize });
});

const schema = z.object({
  name: z.string().trim().min(1),
  // Optional: a counter that does not keep product codes should not have to invent
  // one to save an item. Left empty, one is generated from the name.
  sku: z.string().optional(),
  barcode: z.string().optional(),
  categoryId: z.string().optional(),
  unitId: z.string().optional(),
  costPrice: z.string().default("0"),
  sellingPrice: z.string().default("0"),
  minStock: z.number().int().min(0).default(0),
  description: z.string().optional(),
  /** Variants: the model it belongs to ("iPhone 13") and what sets it apart ("128GB · Blue"). */
  model: z.string().trim().max(120).optional(),
  variant: z.string().trim().max(80).optional(),
  /** Keep an IMEI per unit. Default off: only on when the user ticks it. */
  trackSerial: z.boolean().optional(),
  /** Units on the shelf at creation, so the item can be sold straight away. */
  openingStock: z.number().int().min(0).max(1_000_000).default(0),
  /** False: unlimited quantity, no stock is counted. */
  trackStock: z.boolean().default(true),
  /** Best before (YYYY-MM-DD), for food and medicine; empty for none. */
  expiresAt: z.string().regex(EXPIRY_PATTERN, EXPIRY_FORMAT_ERROR).optional(),
  /** A second-hand phone: its condition, and battery health in %. */
  condition: z.string().trim().max(80).optional(),
  fitsModel: z.string().trim().max(80).optional(),
  batteryHealth: z.number().int().min(0).max(100).nullable().optional(),
  /** Short name for the barcode sticker. */
  labelName: z.string().trim().max(80).optional(),
  /** Phones this part fits. Searching any of them finds this item. */
  compatibleModels: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  /** Barcodes besides the main one; each sells this same item. */
  extraBarcodes: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
});

export const POST = withAuth("item.manage", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  // A phone shop's brand and model words are put right ("samsng a15" → "Samsung A15"); any
  // other shop's names get the basics only (capitals, spaces), so "500g" is not made a phone word.
  const phoneShop = isPhoneShop(await loadModuleAccess(user.businessId));
  body.name = correctProductName(body.name, phoneShop);
  if (body.model) body.model = correctProductName(body.model, phoneShop);
  const expiresAt = expiryDate(body.expiresAt);

  const given = body.sku?.trim();
  const sku = given
    ? given
    : await generateSku(body.name, async (candidate) =>
        Boolean(
          await prisma.item.findUnique({
            where: { businessId_sku: { businessId: user.businessId, sku: candidate } },
            select: { id: true },
          })
        )
      );

  // Only a SKU the user typed can clash in a way worth reporting; a generated one was
  // checked for exactly that as it was made.
  if (given) {
    const dup = await prisma.item.findUnique({
      where: { businessId_sku: { businessId: user.businessId, sku } },
    });
    if (dup) throw new ApiError(422, `SKU ${sku} already exists`);
  }

  const item = await prisma.$transaction(async (tx) => {
    if (body.categoryId) {
      const category = await tx.itemCategory.findFirst({
        where: { id: body.categoryId, businessId: user.businessId, active: true },
        select: { id: true, name: true, parentId: true },
      });
      if (!category) throw new ApiError(404, "Category not found");
      // The whole path ("Phone Second iPhone"), so a brand under Second still tracks an IMEI.
      const tree = await tx.itemCategory.findMany({
        where: { businessId: user.businessId },
        select: { id: true, name: true, parentId: true },
      });
      const byId = new Map<string, CategoryNode>(tree.map((c) => [c.id, c]));
      void ancestorPath(category.parentId, byId);
    }
    if (body.unitId) {
      const unit = await tx.unit.findFirst({
        where: { id: body.unitId, businessId: user.businessId, active: true },
        select: { id: true },
      });
      if (!unit) throw new ApiError(404, "Unit not found");
    }
    if (body.barcode?.trim()) await assertBarcodeFree(tx, { businessId: user.businessId, code: body.barcode });
    const it = await tx.item.create({
      data: {
        businessId: user.businessId,
        name: body.name,
        sku,
        barcode: body.barcode?.trim() || null,
        labelName: body.labelName?.trim() || null,
        categoryId: body.categoryId,
        unitId: body.unitId,
        costPrice: toMinor(body.costPrice),
        sellingPrice: toMinor(body.sellingPrice),
        minStock: body.trackStock ? body.minStock : 0,
        description: body.description,
        model: body.model || null,
        variant: body.model ? body.variant || null : null,
        trackSerial: body.trackStock && Boolean(body.trackSerial),
        trackStock: body.trackStock,
        expiresAt,
        condition: body.condition || null,
        fitsModel: body.fitsModel || null,
        batteryHealth: body.batteryHealth ?? null,
      },
    });
    if (body.openingStock > 0) {
      if (!body.trackStock) throw new ApiError(422, "လက်ကျန် မမှတ်သော ပစ္စည်းတွင် အစလက်ကျန် ထည့်၍ မရပါ");
      if (it.trackSerial) throw new ApiError(422, "IMEI မှတ်သော ပစ္စည်းတွင် IMEI တစ်ခုချင်း ထည့်ရပါမည်");
      const branch = await tx.branch.findFirst({
        where: { businessId: user.businessId, active: true, ...(user.allBranches ? {} : { id: { in: user.branchIds } }) },
        orderBy: { createdAt: "asc" }, select: { id: true },
      });
      if (!branch) throw new ApiError(422, "ဆိုင်ခွဲ မရှိသေးပါ");
      await moveStock(tx, {
        businessId: user.businessId, itemId: it.id, branchId: branch.id,
        type: "ADJUSTMENT", quantity: body.openingStock,
        notes: "အစလက်ကျန်", createdById: user.id,
      });
    }
    if (body.extraBarcodes?.length) {
      await setExtraBarcodes(tx, { businessId: user.businessId, itemId: it.id, codes: body.extraBarcodes, primary: it.barcode });
    }
    if (body.compatibleModels?.length) {
      await setModelTags(tx, { businessId: user.businessId, itemId: it.id, names: body.compatibleModels });
    }
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "CREATE", module: "item", resourceType: "Item", resourceId: it.id,
      after: { name: it.name, sku: it.sku, openingStock: body.openingStock },
    });
    return it;
  });
  return json(item, { status: 201 });
});
