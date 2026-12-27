/** Each Online Shop is its own installable app: the shop's name and the shop's logo,
 *  opening at the shop's own address — not Mahar POS. The manifest and icons live
 *  under /shop/<slug>/ so the maharpos.shop nginx block (which proxies /shop/ to the
 *  app, while /api/ goes elsewhere) serves them on the storefront domain too. */

export const SHOP_PWA_THEME = "#0c7a3b";
// White, matching the icon background, so the splash shows no white square on a tint.
export const SHOP_PWA_BACKGROUND = "#ffffff";
export const SHOP_ICON_SIZES = [192, 512] as const;

export function shopPwaPaths(slug: string) {
  const base = `/shop/${encodeURIComponent(slug)}`;
  return {
    base,
    manifest: `${base}/manifest.webmanifest`,
    icon: (size: number, maskable = false) => `${base}/icon/${size}${maskable ? "?purpose=maskable" : ""}`,
  };
}

/** The manifest for one shop. name and short_name are the shop's own name, as Mahar
 *  asked; id/scope/start_url are the shop address, so two shops install side by side
 *  and neither is the Mahar POS app. */
export function shopManifest(slug: string, shopName: string, intro = "") {
  const p = shopPwaPaths(slug);
  const name = shopName.trim() || "Online Shop";
  return {
    name,
    short_name: name,
    description: intro.trim() || `${name} — ပစ္စည်းများ ကြည့်ပြီး Online မှ မှာယူနိုင်ပါသည်`,
    id: p.base,
    start_url: p.base,
    scope: p.base,
    display: "standalone",
    orientation: "portrait",
    background_color: SHOP_PWA_BACKGROUND,
    theme_color: SHOP_PWA_THEME,
    icons: [
      { src: p.icon(192), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: p.icon(512), sizes: "512x512", type: "image/png", purpose: "any" },
      { src: p.icon(512, true), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

const LOGO_DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/;

/** The shop's logo as a data URL the icon renderer can embed, or null (Mahar fallback).
 *  SVG is never used: from this origin it could carry script. */
export function shopLogoDataUrl(logoUrl: string | null | undefined): string | null {
  if (!logoUrl || logoUrl.length > 1_500_000) return null;
  return LOGO_DATA_URL.test(logoUrl) ? logoUrl : null;
}
