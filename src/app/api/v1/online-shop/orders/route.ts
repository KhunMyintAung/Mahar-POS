import { withAuth, json, pagination, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { ORDER_STATUSES, type OrderStatus } from "@/lib/onlineShop";

/** Orders from the Online Shop, newest first; ?status= narrows them.
 *  ?page=&pageSize= pages through them (pageSize at most 1000); with neither, the newest
 *  200 come back as before. `total` counts every order matching the filter, `counts`
 *  every order by status, so neither depends on the page loaded. */
export const GET = withAuth("sale.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  if (status && !ORDER_STATUSES.includes(status as OrderStatus)) {
    throw new ApiError(422, "အော်ဒါ အခြေအနေ မမှန်ပါ။");
  }
  const paged = sp.has("page") || sp.has("pageSize");
  const { page, pageSize, skip, take } = pagination(req, 50);
  const where = { businessId: user.businessId, ...(status ? { status } : {}) };
  const [total, orders, counts] = await Promise.all([
    prisma.onlineOrder.count({ where }),
    prisma.onlineOrder.findMany({
      where,
      include: { lines: true },
      orderBy: { createdAt: "desc" },
      ...(paged ? { skip, take } : { take: 200 }),
    }),
    prisma.onlineOrder.groupBy({ by: ["status"], where: { businessId: user.businessId }, _count: { _all: true } }),
  ]);
  return json({
    orders,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    total,
    page: paged ? page : 1,
    pageSize: paged ? pageSize : 200,
  });
});
