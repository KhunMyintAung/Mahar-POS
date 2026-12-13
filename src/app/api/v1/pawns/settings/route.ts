import { audit } from "@/lib/audit";
import { ApiError, json, parseBody, withAuth } from "@/lib/api";
import { PAWN_SETTINGS_KEY, pawnSettingsSchema } from "@/lib/pawnTerms";
import { prisma } from "@/lib/prisma";
import { loadPawnSettings } from "@/services/pawnSettingsService";

export const GET = withAuth("settings.manage", async ({ user }) => {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can manage pawn settings");
  return json(await loadPawnSettings(user.businessId));
});

export const PUT = withAuth("settings.manage", async ({ req, user }) => {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can manage pawn settings");
  const before = await loadPawnSettings(user.businessId);
  const settings = await parseBody(req, pawnSettingsSchema);
  await prisma.$transaction(async (tx) => {
    const businessId = user.businessId;
    const key = PAWN_SETTINGS_KEY;
    const value = JSON.stringify(settings);
    await tx.systemSetting.upsert({ where: { businessId_key: { businessId, key } }, create: { businessId, key, value }, update: { value } });
    await audit(tx, { businessId, userId: user.id, action: "UPDATE", module: "pawn", resourceType: "SystemSetting", before, after: settings });
  });
  return json(settings);
});
