import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { toMinor } from "@/lib/money";
import { isPhoneShop } from "@/lib/modules";
import { loadModuleAccess } from "@/lib/moduleAccess";
import {
  ONBOARDING_KEY, SAMPLE_ITEMS, SAMPLE_MARKER, SAMPLE_SKU_PREFIX,
  onboardingComplete, onboardingProgress, onboardingSteps, parseOnboardingState,
  shouldShowOnboarding, type OnboardingState,
} from "@/lib/onboarding";

async function status(businessId: string) {
  const [business, itemCount, sampleCount, saleCount, repairCount, stateRow, modules] =
    await Promise.all([
      prisma.business.findUnique({
        where: { id: businessId },
        select: { createdAt: true },
      }),
      prisma.item.count({ where: { businessId, deletedAt: null, active: true } }),
      prisma.item.count({ where: { businessId, deletedAt: null, sku: { startsWith: SAMPLE_SKU_PREFIX } } }),
      prisma.sale.count({ where: { businessId, deletedAt: null, status: "COMPLETED" } }),
      prisma.repairJob.count({ where: { businessId } }).catch(() => 0),
      prisma.systemSetting.findUnique({
        where: { businessId_key: { businessId, key: ONBOARDING_KEY } },
        select: { value: true },
      }),
      loadModuleAccess(businessId),
    ]);
  if (!business) throw new ApiError(404, "ဆိုင် မတွေ့ပါ");
  const state = parseOnboardingState(stateRow?.value);
  const phoneShop = isPhoneShop(modules);
  const steps = onboardingSteps({ itemCount, sampleCount, saleCount, repairCount, phoneShop });
  return {
    show: shouldShowOnboarding({ businessCreatedAt: business.createdAt, state, steps }),
    complete: onboardingComplete(steps),
    progress: onboardingProgress(steps),
    steps, sampleCount, itemCount, saleCount, repairCount, phoneShop,
  };
}

async function saveState(businessId: string, patch: Partial<OnboardingState>) {
  const row = await prisma.systemSetting.findUnique({
    where: { businessId_key: { businessId, key: ONBOARDING_KEY } },
    select: { value: true },
  });
  const next: OnboardingState = {
    ...parseOnboardingState(row?.value),
    startedAt: parseOnboardingState(row?.value).startedAt ?? new Date().toISOString(),
    ...patch,
  };
  await prisma.systemSetting.upsert({
    where: { businessId_key: { businessId, key: ONBOARDING_KEY } },
    create: { businessId, key: ONBOARDING_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}

export const GET = withAuth(null, async ({ user }) => json(await status(user.businessId)));

const bodySchema = z.object({
  action: z.enum(["dismiss", "complete", "sample", "delete-sample"]),
});

export const POST = withAuth(null, async ({ req, user }) => {
  const body = await parseBody(req, bodySchema);
  const now = new Date().toISOString();

  if (body.action === "dismiss") {
    // Close always works, for whoever is looking at the card, and stays closed.
    await saveState(user.businessId, { dismissedAt: now });
  } else if (body.action === "complete") {
    await saveState(user.businessId, { completedAt: now });
  } else if (body.action === "sample" || body.action === "delete-sample") {
    if (!user.permissions.includes("item.manage")) throw new ApiError(403, "ပစ္စည်း စီမံခွင့် မရှိပါ");
    if (body.action === "sample") {
      const branch = await prisma.branch.findFirst({
        where: { businessId: user.businessId, ...(user.allBranches ? {} : { id: { in: user.branchIds } }) },
        orderBy: { createdAt: "asc" }, select: { id: true },
      });
      if (!branch) throw new ApiError(422, "ဆိုင်ခွဲ မရှိသေးပါ");
      await prisma.$transaction(async (tx) => {
        for (const s of SAMPLE_ITEMS) {
          const existing = await tx.item.findUnique({
            where: { businessId_sku: { businessId: user.businessId, sku: s.sku } },
            select: { id: true, deletedAt: true },
          });
          if (existing && !existing.deletedAt) continue;
          const item = existing
            ? await tx.item.update({ where: { id: existing.id }, data: { deletedAt: null, active: true } })
            : await tx.item.create({
                data: {
                  businessId: user.businessId, name: s.name, sku: s.sku,
                  costPrice: toMinor(String(s.costPrice)), sellingPrice: toMinor(String(s.sellingPrice)),
                  description: SAMPLE_MARKER,
                },
              });
          await tx.stockLevel.upsert({
            where: { itemId_branchId: { itemId: item.id, branchId: branch.id } },
            create: { itemId: item.id, branchId: branch.id, quantity: s.qty },
            update: { quantity: s.qty },
          });
          await tx.stockMovement.create({
            data: {
              businessId: user.businessId, itemId: item.id, branchId: branch.id,
              type: "ADJUSTMENT", quantity: s.qty, qtyAfter: s.qty,
              refType: "ONBOARDING_SAMPLE", notes: SAMPLE_MARKER, createdById: user.id,
            },
          });
        }
        await audit(tx, {
          businessId: user.businessId, userId: user.id, action: "onboarding.sample",
          module: "item", after: { count: SAMPLE_ITEMS.length },
        });
      });
      await saveState(user.businessId, {});
    } else {
      // Soft-delete only the marked samples; a sample that was sold keeps its sale
      // history, it just leaves the catalogue and the shelf.
      const samples = await prisma.item.findMany({
        where: { businessId: user.businessId, deletedAt: null, sku: { startsWith: SAMPLE_SKU_PREFIX } },
        select: { id: true },
      });
      await prisma.$transaction(async (tx) => {
        for (const s of samples) {
          await tx.stockLevel.updateMany({ where: { itemId: s.id }, data: { quantity: 0 } });
          await tx.item.update({ where: { id: s.id }, data: { deletedAt: new Date(), active: false } });
        }
        await audit(tx, {
          businessId: user.businessId, userId: user.id, action: "onboarding.sample.delete",
          module: "item", after: { count: samples.length },
        });
      });
    }
  }
  return json(await status(user.businessId));
});
