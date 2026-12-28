import { withAuth, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { gateProFeatures, isPhoneShop, parseModuleAccess } from "@/lib/modules";
import { parsePawnSettings, PAWN_SETTINGS_KEY } from "@/lib/pawnTerms";
import { isPaidPlan, planOf, proDaysLeft, tierOf, PRO_PRICE_MMK, TIER_PRICE_MMK, TERM_SAVING_MMK, TIER_PRICE_THB, TERM_SAVING_THB } from "@/lib/plan";
import { proPayInfo } from "@/lib/proPay";
import { appEdition, EDITION_COOKIE } from "@/lib/edition";
import { cloudPrintEnabled } from "@/lib/cloudPrint";
import { DEFAULT_THIRD_PARTY_PRINT, parseThirdPartyPrint, THIRD_PARTY_PRINT_KEY } from "@/lib/thirdPartyPrint";
import { PARTNER_SHOP_SETTINGS_KEY, parsePartnerShopSettings } from "@/lib/partnerShopSettings";
import { parseSettingValue } from "@/lib/settingJson";
import { isShopOwner } from "@/lib/permissions";

export const GET = withAuth(null, async ({ req, user }) => {
  // The shop's own details, so a printed slip can carry them. Anyone signed in already
  // belongs to this business, so there is nothing here they may not see.
  const [business, branches, myStaff, settings] = await Promise.all([
    prisma.business.findUnique({
      where: { id: user.businessId },
      select: { name: true, phone: true, address: true, city: true, currency: true, timezone: true, logoUrl: true, proUntil: true, proTier: true },
    }),
    prisma.branch.findMany({
      where: {
        businessId: user.businessId,
        active: true,
        ...(user.allBranches ? {} : { id: { in: user.branchIds } }),
      },
      select: { id: true, name: true, code: true },
    }),
    // The four settings this screen keys off, in one read rather than four.
    // A login linked to a staff record gets My Salary (their own pay only) —
    // except the Owner, who manages pay in Staff and never sees My Salary.
    prisma.staff.findFirst({ where: { businessId: user.businessId, userId: user.id }, select: { id: true } }),
    prisma.systemSetting.findMany({
      where: {
        businessId: user.businessId,
        key: { in: ["modules", THIRD_PARTY_PRINT_KEY, PAWN_SETTINGS_KEY, PARTNER_SHOP_SETTINGS_KEY] },
      },
      select: { key: true, value: true },
    }),
  ]);
  const settingRows = Array.isArray(settings) ? settings : [];
  const settingOf = (key: string) => settingRows.find((row: { key: string }) => row.key === key);
  const moduleSetting = settingOf("modules");
  const printSetting = settingOf(THIRD_PARTY_PRINT_KEY);
  const pawnSetting = settingOf(PAWN_SETTINGS_KEY);
  const partnerSetting = settingOf(PARTNER_SHOP_SETTINGS_KEY);

  let modules = parseModuleAccess({ miniMartEnabled: true });
  if (moduleSetting) {
    try {
      modules = parseModuleAccess(JSON.parse(moduleSetting.value));
    } catch {
      modules = parseModuleAccess({ miniMartEnabled: true });
    }
  }

  // Freemium: Pro while proUntil is in the future (a paid period or the free trial). On Free,
  // the Pro-only features are turned off so the app hides them.
  const planName = planOf(business?.proUntil);
  // Paid badge: a bought period on record (approved payment or operator extension),
  // not the free trial. Only checked while on a plan; Free never carries the badge.
  let paid = false;
  if (planName === "PRO") {
    const [approvedPayments, extensionRows] = await Promise.all([
      prisma.proPayment.count({ where: { businessId: user.businessId, status: "APPROVED" } }),
      prisma.auditLog.findMany({
        where: { businessId: user.businessId, module: "admin", resourceType: "Business", resourceId: user.businessId },
        orderBy: { createdAt: "desc" }, take: 50, select: { after: true },
      }),
    ]);
    const extended = extensionRows.some((row: { after: string | null }) => {
      try {
        const after = JSON.parse(row.after ?? "{}") as { proMonths?: unknown; proDays?: unknown };
        return (typeof after.proMonths === "number" ? after.proMonths : 0) + (typeof after.proDays === "number" ? after.proDays : 0) > 0;
      } catch { return false; }
    });
    paid = isPaidPlan(planName, approvedPayments > 0 || extended);
  }
  const plan = {
    plan: planName,
    paid,
    proUntil: business?.proUntil ?? null,
    daysLeft: proDaysLeft(business?.proUntil),
    priceMMK: PRO_PRICE_MMK,
    // The paid level the shop is on (Pro unless it bought Fully Access), and the price list.
    tier: tierOf(business?.proTier),
    tierPriceMMK: TIER_PRICE_MMK,
    termSavingMMK: TERM_SAVING_MMK,
    // Thai shops pay in baht on their own price list.
    tierPriceTHB: TIER_PRICE_THB,
    termSavingTHB: TERM_SAVING_THB,
    // The operator's KBZ Pay account and PromptPay code the shop pays into, from the server (never
    // hardcoded). Empty name/phone means the operator has not set it up yet; the screen says so.
    pay: proPayInfo(),
  };
  modules = { ...modules, features: gateProFeatures(modules.features, planName === "PRO") };

  let thirdPartyPrint = DEFAULT_THIRD_PARTY_PRINT;
  if (printSetting) {
    try { thirdPartyPrint = parseThirdPartyPrint(JSON.parse(printSetting.value)); } catch { /* keep the default */ }
  }

  // Whether this shop may send phone slips to its counter printer (CLOUD_PRINT_BUSINESS_IDS).
  return json({
    user, business, branches, modules, plan, myPayroll: Boolean(myStaff) && !isShopOwner(user),
    pawnEnabled: isPhoneShop(modules) && parsePawnSettings(pawnSetting?.value).enabled,
    partnerShops: parsePartnerShopSettings(partnerSetting ? parseSettingValue(partnerSetting.value) : undefined),
    edition: appEdition(req.cookies.get(EDITION_COOKIE)?.value),
    cloudPrint: cloudPrintEnabled(user.businessId),
    thirdPartyPrint,
  });
});
