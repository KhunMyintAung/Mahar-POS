import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { loadShopCover, parseShopCatalogQuery, publicShopCatalog, shopLinkHref, shopMapHref, SHOP_LINK_KINDS } from "@/lib/onlineShop";
import { SHOP_PWA_THEME, shopPwaPaths } from "@/lib/shopPwa";
import { ShopFront } from "@/components/ShopFront";

/** A shop's Online Shop: its items shown online, with photos, price and stock, and a cart
 *  that sends the order to the shop. Read fresh on every visit, so stock is as it is now. */

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const shop = await publicShopCatalog(slug, parseShopCatalogQuery(new URLSearchParams()));
  if (!shop) return { title: "Shop not found", robots: { index: false, follow: false } };
  const first = shop.featured?.images[0] ?? shop.items.find((i) => i.images.length)?.images[0];
  const pwa = shopPwaPaths(slug);
  return {
    title: `${shop.business.name} · Online Shop`,
    description: shop.cfg.intro || `${shop.business.name} — ပစ္စည်းများ ကြည့်ပြီး Online မှ မှာယူနိုင်ပါသည်`,
    alternates: { canonical: `/shop/${slug}` },
    // The shop installs as its own app (shop name + shop logo), overriding the
    // Mahar POS manifest/icons/apple title inherited from the root layout.
    manifest: pwa.manifest,
    applicationName: shop.business.name,
    appleWebApp: { capable: true, title: shop.business.name, statusBarStyle: "default" },
    icons: {
      icon: [
        { url: pwa.icon(192), sizes: "192x192", type: "image/png" },
        { url: pwa.icon(512), sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: pwa.icon(192), sizes: "192x192", type: "image/png" }],
    },
    openGraph: first ? { images: [{ url: `/api/public/item-image/${first}` }] } : undefined,
  };
}

export const viewport: Viewport = { themeColor: SHOP_PWA_THEME };

export default async function ShopPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shop = await publicShopCatalog(slug, parseShopCatalogQuery(new URLSearchParams()));
  if (!shop) notFound();
  const cover = await loadShopCover(shop.business.id);
  const links = SHOP_LINK_KINDS.map((kind) => ({ kind, href: shopLinkHref(kind, shop.cfg.links[kind]) })).filter((l) => l.href);
  return (
    <ShopFront
      slug={slug}
      shop={{
        name: shop.business.name,
        logo: shop.business.logoUrl ? `/api/public/shop-logo/${shop.business.id}` : "",
        address: shop.business.address ?? "",
        phone: shop.cfg.phone || shop.business.phone || "",
        intro: shop.cfg.intro,
        delivery: shop.cfg.delivery,
        payment: shop.cfg.payment,
        cover: cover ? `/api/public/shop/${encodeURIComponent(slug)}/cover?v=${cover.version}` : "",
        mapHref: shopMapHref(shop.cfg.mapUrl, shop.business.latitude, shop.business.longitude, shop.business.address),
        links,
        gameTopupUrl: shop.cfg.gameTopupUrl,
      }}
      items={shop.items.map((i) => ({ ...i, price: i.price.toString() }))}
      total={shop.total}
      totalItems={shop.totalItems}
      categories={shop.categories}
      featured={shop.featured ? { ...shop.featured, price: shop.featured.price.toString() } : null}
    />
  );
}
