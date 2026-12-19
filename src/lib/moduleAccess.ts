import { prisma } from "@/lib/prisma";
import { parseModuleAccess, type ModuleAccess } from "@/lib/modules";

/** The stored "modules" value read as menu switches. A missing or unreadable setting
 *  reads the way /auth/me reads it, so the server and the screen agree. Split out so a
 *  caller that already fetched the row (the dashboard) need not fetch it again. */
export function moduleAccessFromStored(value: string | null | undefined): ModuleAccess {
  try {
    if (value) return parseModuleAccess(JSON.parse(value));
  } catch {
    // Unreadable: fall through to the defaults.
  }
  return parseModuleAccess({ miniMartEnabled: true });
}

/** The shop's stored menu switches and type. */
export async function loadModuleAccess(businessId: string): Promise<ModuleAccess> {
  const row = await prisma.systemSetting.findUnique({
    where: { businessId_key: { businessId, key: "modules" } },
    select: { value: true },
  });
  return moduleAccessFromStored(row?.value);
}
