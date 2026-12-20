import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { isPhoneShop, moduleSettingFromFeatures, parseModuleAccess } from "@/lib/modules";
import { TELEGRAM_REPORTS_KEY } from "@/lib/telegramReports";
import { GSHEET_KEY } from "@/lib/gsheetBackup";
import { ONLINE_SHOP_COVER_KEY } from "@/lib/onlineShop";
import { VPN_PAYMENT_KEY } from "@/lib/vpnShop";
import { parseSettingValue, settingsRecord } from "@/lib/settingJson";
import { PAWN_SETTINGS_KEY } from "@/lib/pawnTerms";
import { PARTNER_SHOP_SETTINGS_KEY, partnerShopSettingsSchema } from "@/lib/partnerShopSettings";
import { PARTNER_WORKSPACE_PREFIX } from "@/lib/partnerWorkspace";
import { PARTNER_PORTAL_KEY_PREFIX } from "@/lib/partnerPortal";
import { TAX_SETTINGS_KEY, taxSettingsSchema } from "@/lib/tax";

// Keys with secrets in them, read and written only by their own owner-only routes; and the
// shop cover photo, too big to send with every settings read, which has its own route.
// VPN's payment details belong to the bot's VPN menu (vpnShop.ts), not the Settings page.
const PRIVATE_KEYS = [TELEGRAM_REPORTS_KEY, GSHEET_KEY, ONLINE_SHOP_COVER_KEY, VPN_PAYMENT_KEY, PAWN_SETTINGS_KEY];

// Settings are namespaced JSON documents per business: about, business_profile, modules…

export const GET = withAuth(null, async ({ req, user }) => {
  const key = req.nextUrl.searchParams.get("key");
  // One key asked for (?key=): just that setting, without the shop's profile and logo, which
  // only the full read needs; it kept a small read at 40KB.
  const [business, settings] = await Promise.all([
    key ? null : prisma.business.findUnique({ where: { id: user.businessId } }),
    prisma.systemSetting.findMany({
      where: {
        businessId: user.businessId,
        key: key ? { equals: key, notIn: PRIVATE_KEYS } : { notIn: PRIVATE_KEYS },
        NOT: [PARTNER_PORTAL_KEY_PREFIX, PARTNER_WORKSPACE_PREFIX].map((prefix) => ({ key: { startsWith: prefix } })),
      },
    }),
  ]);
  return json({
    ...(business ? { business } : {}),
    // One plain-text row must not 500 the whole read. Settings stays on its spinner
    // until this returns, and only then draws the page.
    settings: settingsRecord(settings),
  });
});

const schema = z.object({
  key: z.string().min(1),
  value: z.record(z.string(), z.unknown()),
});

export const PUT = withAuth("settings.manage", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  if (PRIVATE_KEYS.includes(body.key) || [PARTNER_PORTAL_KEY_PREFIX, PARTNER_WORKSPACE_PREFIX].some((prefix) => body.key.startsWith(prefix))) {
    throw new ApiError(422, "This setting has its own page");
  }
  const partnerShopSetting = body.key === PARTNER_SHOP_SETTINGS_KEY;
  const stored = body.key === "modules" || partnerShopSetting
    ? await prisma.systemSetting.findUnique({
        where: { businessId_key: { businessId: user.businessId, key: "modules" } },
        select: { value: true },
      })
    : null;
  // Saving the menu keeps the shop's type; only the switches change.
  let value = body.key === "modules"
    ? moduleSettingFromFeatures(
        parseModuleAccess(body.value).features,
        stored ? parseModuleAccess(parseSettingValue(stored.value)).category : "CUSTOM",
      )
    : body.value;
  if (partnerShopSetting) {
    const access = parseModuleAccess(stored ? parseSettingValue(stored.value) : { miniMartEnabled: true });
    if (!isPhoneShop(access) || !access.features.repair) throw new ApiError(403, "Partner Shops requires phone shop repairs");
    const result = partnerShopSettingsSchema.safeParse(body.value);
    if (!result.success) throw new ApiError(422, "Invalid Partner Shops settings");
    value = result.data;
  }
  if (body.key === TAX_SETTINGS_KEY) {
    const result = taxSettingsSchema.safeParse(body.value);
    if (!result.success) throw new ApiError(422, "Invalid tax settings");
    value = result.data;
  }
  const setting = await prisma.$transaction(async (tx) => {
    const before = await tx.systemSetting.findUnique({
      where: { businessId_key: { businessId: user.businessId, key: body.key } },
    });
    const s = await tx.systemSetting.upsert({
      where: { businessId_key: { businessId: user.businessId, key: body.key } },
      create: { businessId: user.businessId, key: body.key, value: JSON.stringify(value) },
      update: { value: JSON.stringify(value) },
    });
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "UPDATE", module: "settings", resourceType: "SystemSetting", resourceId: s.id,
      before: before ? parseSettingValue(before.value) : undefined,
      after: value,
    });
    return s;
  });
  return json({ key: setting.key, value: parseSettingValue(setting.value) });
});

const bizSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  telegram: z.string().optional(),
  website: z.string().optional(),
  websiteLabel: z.string().trim().max(40).optional(),
  city: z.string().trim().max(80).optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  // The logo is kept as a small data URL (the settings page shrinks it first), so it needs
  // no file storage and prints from anywhere. Empty removes it.
  logoUrl: z
    .string()
    .max(400_000, "Logo is too large")
    .refine((v) => v === "" || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v), "Logo must be a PNG, JPEG or WebP image")
    .transform((v) => (v === "" ? null : v))
    .optional(),
});

export const PATCH = withAuth("settings.manage", async ({ req, user }) => {
  const body = await parseBody(req, bizSchema);
  if (Object.keys(body).length === 0) throw new ApiError(422, "Nothing to update");
  const business = await prisma.$transaction(async (tx) => {
    const b = await tx.business.update({ where: { id: user.businessId }, data: body });
    await audit(tx, {
      businessId: user.businessId, userId: user.id,
      action: "UPDATE", module: "settings", resourceType: "Business", resourceId: b.id,
      // The image itself would bloat every audit row; that it changed is what matters.
      after: body.logoUrl === undefined ? body : { ...body, logoUrl: body.logoUrl ? "(new logo)" : "(removed)" },
    });
    return b;
  });
  return json(business);
});
