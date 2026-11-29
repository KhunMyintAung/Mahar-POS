/** Public site origin used by metadata, robots and sitemap. Keep shared values outside
 * Next.js special route/layout modules, which only allow framework-defined exports. */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://maharpos.shop";
