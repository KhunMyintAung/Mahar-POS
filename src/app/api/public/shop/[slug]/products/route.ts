import { NextRequest, NextResponse } from "next/server";
import { parseShopCatalogQuery, publicShopCatalog } from "@/lib/onlineShop";

export const dynamic = "force-dynamic";

/** One page of a shop's Online Shop catalogue (?page&pageSize&category&search&sort),
 *  so a shop with thousands of items never sends them all to a customer's phone. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const catalog = await publicShopCatalog(slug, parseShopCatalogQuery(req.nextUrl.searchParams));
  if (!catalog) return NextResponse.json({ ok: false, error: "ဆိုင် မတွေ့ပါ" }, { status: 404 });
  return NextResponse.json({
    ok: true,
    items: catalog.items.map((i) => ({ ...i, price: i.price.toString() })),
    total: catalog.total,
    totalItems: catalog.totalItems,
    page: catalog.page,
    pageSize: catalog.pageSize,
    totalPages: catalog.totalPages,
    categories: catalog.categories,
  }, { headers: { "Cache-Control": "no-store" } });
}
