import { withAuth, json, pagination } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { countPublishedItems, stockByItem } from "@/lib/onlineShop";
import { itemImageRef } from "@/lib/itemImageUrl";

/** Every active item, with whether it is shown online and its photos, for the Products tab.
 *  ?page=&pageSize= pages through them (pageSize at most 1000); with neither, the whole
 *  list comes back as before. `total` counts the list, `publishedCount` the items the
 *  storefront actually shows (onlineVisible + active + not deleted, as in publicShop),
 *  so the count stays right even when only one page is loaded. */
export const GET = withAuth("item.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const paged = sp.has("page") || sp.has("pageSize");
  const { page, pageSize, skip, take } = pagination(req, 50);
  const where = { businessId: user.businessId, active: true, deletedAt: null };
  const [total, publishedCount, items] = await Promise.all([
    prisma.item.count({ where }),
    countPublishedItems(user.businessId),
    prisma.item.findMany({
      where,
      select: {
        id: true, name: true, sku: true, sellingPrice: true, onlineVisible: true, description: true,
        category: { select: { name: true } },
        images: { select: { id: true, url: true }, orderBy: [{ sort: "asc" }, { createdAt: "asc" }] },
      },
      orderBy: [{ onlineVisible: "desc" }, { name: "asc" }],
      ...(paged ? { skip, take } : {}),
    }),
  ]);
  const stock = await stockByItem(items.map((i) => i.id));
  return json({
    items: items.map((i) => ({
      id: i.id, name: i.name, sku: i.sku, price: i.sellingPrice, onlineVisible: i.onlineVisible,
      description: i.description ?? "", category: i.category?.name ?? "",
      stock: stock.get(i.id) ?? 0, images: i.images.map(itemImageRef),
    })),
    total,
    publishedCount,
    page: paged ? page : 1,
    pageSize: paged ? pageSize : total,
  });
});
