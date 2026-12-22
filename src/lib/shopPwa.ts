import { loadOnlineShop } from "./onlineShop";
import { prisma } from "./prisma";

export * from "./shopPwaManifest";

/** The shop behind a slug, only while its Online Shop is on (same rule as the page). */
export async function loadShopPwa(slug: string) {
  const business = await prisma.business.findUnique({
    where: { shopSlug: slug },
    select: { id: true, name: true, logoUrl: true },
  });
  if (!business) return null;
  const cfg = await loadOnlineShop(business.id);
  if (!cfg.enabled) return null;
  return { business, cfg };
}

