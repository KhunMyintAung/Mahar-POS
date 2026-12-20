import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { countPublishedItems } from "@/lib/onlineShop";

/** Show or hide many items online in one go: POST { ids, onlineVisible }.
 *  All or nothing, like the items bulk route: every id must be this shop's own live
 *  item, or nothing changes. Answers { updated, onlineVisible, publishedCount },
 *  publishedCount being what the storefront shows afterwards. */
const schema = z.object({
  ids: z.array(z.string({ error: "ပစ္စည်း မမှန်ပါ။" }).min(1, "ပစ္စည်း မမှန်ပါ။"), { error: "ပစ္စည်း ရွေးပါ။" })
    .min(1, "ပစ္စည်း ရွေးပါ။")
    .max(500, "တစ်ခါလျှင် ပစ္စည်း ၅၀၀ ထက် ပို၍ မရပါ။"),
  onlineVisible: z.boolean({ error: "Online တွင် ပြမည်/မပြမည် မမှန်ပါ။" }),
});

export const POST = withAuth("item.manage", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  const ids = [...new Set(body.ids)];
  const updated = await prisma.$transaction(async (tx) => {
    const items = await tx.item.findMany({
      where: { id: { in: ids }, businessId: user.businessId, deletedAt: null },
      select: { id: true, onlineVisible: true },
    });
    if (items.length !== ids.length) {
      throw new ApiError(404, "ပစ္စည်းအချို့ မတွေ့ပါ။ စာမျက်နှာကို ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။");
    }
    const changed = items.filter((i) => i.onlineVisible !== body.onlineVisible);
    if (changed.length > 0) {
      await tx.item.updateMany({
        where: { id: { in: changed.map((i) => i.id) }, businessId: user.businessId },
        data: { onlineVisible: body.onlineVisible },
      });
      await audit(tx, {
        businessId: user.businessId, userId: user.id,
        action: body.onlineVisible ? "online_shop.publish" : "online_shop.unpublish", module: "item",
        resourceType: "Item", resourceId: `bulk:${changed.length}`,
        before: { onlineVisible: !body.onlineVisible, ids: changed.map((i) => i.id) },
        after: { onlineVisible: body.onlineVisible },
      });
    }
    return changed.length;
  });
  return json({ updated, onlineVisible: body.onlineVisible, publishedCount: await countPublishedItems(user.businessId) });
});
