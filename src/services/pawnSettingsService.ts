import { ApiError } from "@/lib/api";
import { loadModuleAccess } from "@/lib/moduleAccess";
import { isPhoneShop } from "@/lib/modules";
import { parsePawnSettings, PAWN_SETTINGS_KEY } from "@/lib/pawnTerms";
import { prisma } from "@/lib/prisma";

export async function loadPawnSettings(businessId: string) {
  const [modules, row] = await Promise.all([
    loadModuleAccess(businessId),
    prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: PAWN_SETTINGS_KEY } }, select: { value: true } }),
  ]);
  if (!isPhoneShop(modules)) throw new ApiError(403, "Pawn items are available to phone shops only");
  return parsePawnSettings(row?.value);
}

export async function requireEnabledPawnTerms(businessId: string) {
  const { enabled, ...terms } = await loadPawnSettings(businessId);
  if (!enabled) throw new ApiError(403, "Pawn items are turned off in Settings");
  return terms;
}
