import { NextResponse } from "next/server";
import { loadShopPwa } from "@/lib/shopPwa";

export const dynamic = "force-dynamic";

/** This shop's service worker, scoped to /shop/<slug>. The root worker (/sw.js)
 *  only exists on the app domain; on maharpos.shop the storefront had none, so
 *  Chrome never offered to install the shop. Network-first, with the last seen
 *  shop page as the offline fallback. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shop = await loadShopPwa(slug);
  if (!shop) return new NextResponse(null, { status: 404 });
  const base = `/shop/${encodeURIComponent(slug)}`;
  const js = `
const CACHE = ${JSON.stringify(`shop-pwa-${slug}`)};
const START = ${JSON.stringify(base)};
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add(START)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(START, copy)).catch(() => {}); }
      return r;
    }).catch(() => caches.match(START).then((c) => c || Response.error())));
  }
});
`;
  return new NextResponse(js, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Service-Worker-Allowed": base,
    },
  });
}
