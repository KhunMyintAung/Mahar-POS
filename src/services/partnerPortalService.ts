import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "@/lib/api";
import { isPhoneShop, parseModuleAccess } from "@/lib/modules";
import { prisma } from "@/lib/prisma";
import { parseSettingValue } from "@/lib/settingJson";
import { PARTNER_SHOP_SETTINGS_KEY, parsePartnerShopSettings } from "@/lib/partnerShopSettings";
import {
  PARTNER_PORTAL_KEY_PREFIX, portalIdSchema, type PortalComment, type PortalCustomerPrice, type PortalDecision,
  type PortalIntake, type PortalReceipt, type PortalRow,
} from "@/lib/partnerPortal";

export type PortalRecord = {
  branchId?: string;
  partner: string; currency: string; rows: PortalRow[]; requests: PortalIntake[]; decisions: PortalDecision[];
  receipts?: PortalReceipt[];
  customerPrices?: PortalCustomerPrice[];
  comments?: PortalComment[];
};

export function portalKey(id: string) {
  return PARTNER_PORTAL_KEY_PREFIX + id;
}

export function partnerAccessCookie(shop: string) {
  return "partner_access_" + createHash("sha256").update(shop).digest("hex");
}

export function portalToken(id: string) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new ApiError(503, "Partner link unavailable");
  const signature = createHmac("sha256", secret).update(`partner-portal:${id}`).digest("base64url");
  return `${id}.${signature}`;
}

export function tokenPortalId(token: string) {
  const [id, signature, extra] = token.split(".");
  if (extra !== undefined || !portalIdSchema.safeParse(id).success || !/^[\w-]{43}$/.test(signature ?? "")) return null;
  const expected = Buffer.from(portalToken(id));
  const received = Buffer.from(token);
  return received.length === expected.length && timingSafeEqual(received, expected) ? id : null;
}

export async function requirePartnerShops(businessId: string) {
  const settings = await prisma.systemSetting.findMany({
    where: { businessId, key: { in: ["modules", PARTNER_SHOP_SETTINGS_KEY] } },
    select: { key: true, value: true },
  });
  const values = new Map(settings.map(({ key, value }) => [key, parseSettingValue(value)]));
  const access = parseModuleAccess(values.get("modules"));
  if (!isPhoneShop(access) || !access.features.repair || !parsePartnerShopSettings(values.get(PARTNER_SHOP_SETTINGS_KEY)).enabled) {
    throw new ApiError(404, "Partner link not found");
  }
}

export async function readPortal(id: string, businessId?: string) {
  return prisma.systemSetting.findFirst({ where: { key: portalKey(id), businessId } });
}

export async function updatePortal(id: string, businessId: string, update: (current: PortalRecord) => PortalRecord) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await readPortal(id, businessId);
    if (!row) throw new ApiError(404, "Partner link not found");
    const next = update(JSON.parse(row.value) as PortalRecord);
    const value = JSON.stringify(next);
    if (value === row.value) return next;
    const saved = await prisma.systemSetting.updateMany({
      where: { id: row.id, businessId, value: row.value }, data: { value },
    });
    if (saved.count) return next;
  }
  throw new ApiError(409, "Partner records changed. Please try again.");
}
