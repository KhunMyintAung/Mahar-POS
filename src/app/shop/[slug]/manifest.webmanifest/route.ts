import { NextResponse } from "next/server";
import { loadShopPwa, shopManifest } from "@/lib/shopPwa";

export const dynamic = "force-dynamic";

/** This shop's own PWA manifest: shop name, shop logo icons, shop start address.
 *  Under /shop/<slug>/ so it is served on maharpos.shop (nginx proxies /shop/)
 *  as well as on the app domain. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shop = await loadShopPwa(slug);
  if (!shop) return new NextResponse(null, { status: 404 });
  return NextResponse.json(shopManifest(slug, shop.business.name, shop.cfg.intro), {
    headers: {
      "Content-Type": "application/manifest+json",
      // Short cache: a renamed shop or new logo should show up soon, not next month.
      "Cache-Control": "public, max-age=300",
    },
  });
}
