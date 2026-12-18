import { z } from "zod";

export const PARTNER_SHOP_SETTINGS_KEY = "partner_shop_settings";

export const partnerShopSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  approvalRequired: z.boolean().default(true),
});

export type PartnerShopSettings = z.infer<typeof partnerShopSettingsSchema>;

export function parsePartnerShopSettings(value: unknown): PartnerShopSettings {
  const result = partnerShopSettingsSchema.safeParse(value);
  return result.success ? result.data : { enabled: false, approvalRequired: true };
}
