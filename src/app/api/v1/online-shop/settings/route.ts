import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { countPublishedItems, loadOnlineShop, loadShopCover, parseOnlineShop, saveOnlineShop, slugProblem, suggestSlug, SHOP_LINK_KINDS } from "@/lib/onlineShop";

/** The Online Shop's address and the words on its page. `publishedCount` is what the
 *  storefront lists (onlineVisible + active + not deleted, as in publicShop). */
export const GET = withAuth("item.view", async ({ user }) => {
  const [business, cfg, cover, publishedCount] = await Promise.all([
    prisma.business.findUnique({ where: { id: user.businessId }, select: { name: true, phone: true, shopSlug: true, latitude: true, address: true } }),
    loadOnlineShop(user.businessId),
    loadShopCover(user.businessId),
    countPublishedItems(user.businessId),
  ]);
  return json({
    ...cfg,
    publishedCount,
    slug: business?.shopSlug ?? "",
    suggestedSlug: suggestSlug(business?.name ?? ""),
    shopPhone: business?.phone ?? "",
    // What the map button falls back to when there is no Maps link.
    hasLocation: business?.latitude != null,
    hasAddress: Boolean(business?.address?.trim()),
    cover: cover ? `/api/v1/online-shop/cover?v=${cover.version}` : "",
  });
});

const tooLong = (what: string, max: number) => `${what} ရှည်လွန်းပါသည်။ စာလုံး ${max} ထက် မပိုပါနှင့်။`;
const schema = z.object({
  slug: z.string({ error: "ဆိုင် လိပ်စာ ထည့်ပါ။" }).trim().toLowerCase(),
  enabled: z.boolean({ error: "ဆိုင် ဖွင့်မည်/ပိတ်မည် မမှန်ပါ။" }),
  intro: z.string({ error: "မိတ်ဆက် စာသား မမှန်ပါ။" }).max(300, tooLong("မိတ်ဆက် စာသား", 300)),
  delivery: z.string({ error: "ပို့ဆောင်ရေး စာသား မမှန်ပါ။" }).max(300, tooLong("ပို့ဆောင်ရေး စာသား", 300)),
  payment: z.string({ error: "ငွေပေးချေမှု စာသား မမှန်ပါ။" }).max(300, tooLong("ငွေပေးချေမှု စာသား", 300)),
  phone: z.string({ error: "ဖုန်းနံပါတ် မမှန်ပါ။" }).max(40, tooLong("ဖုန်းနံပါတ်", 40)),
  // Optional, so a page still open from before these existed can save.
  mapUrl: z.string({ error: "မြေပုံ လင့်ခ် မမှန်ပါ။" }).max(500, tooLong("မြေပုံ လင့်ခ်", 500)).optional(),
  links: z.object(Object.fromEntries(SHOP_LINK_KINDS.map((k) => [k, z.string({ error: "လင့်ခ် မမှန်ပါ။" }).max(200, tooLong("လင့်ခ်", 200)).optional()]))).optional(),
  gameTopupUrl: z.string({ error: "Game Top-up လင့်ခ် မမှန်ပါ။" }).max(500, tooLong("Game Top-up လင့်ခ်", 500)).optional(),
});

export const PUT = withAuth("item.manage", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  const problem = slugProblem(body.slug);
  if (problem) throw new ApiError(422, problem);
  const taken = await prisma.business.findFirst({ where: { shopSlug: body.slug, id: { not: user.businessId } }, select: { id: true } });
  if (taken) throw new ApiError(409, "ဒီ ဆိုင် လိပ်စာကို အခြားဆိုင် သုံးထားပြီးပါပြီ။ အခြား လိပ်စာ ရွေးပါ။");
  const before = await loadOnlineShop(user.businessId);
  // parseOnlineShop keeps only real web links, so the shop page never carries a bad one.
  const cfg = parseOnlineShop({
    enabled: body.enabled, intro: body.intro, delivery: body.delivery, payment: body.payment, phone: body.phone.trim(),
    mapUrl: body.mapUrl ?? before.mapUrl,
    links: body.links ?? before.links,
    gameTopupUrl: body.gameTopupUrl ?? before.gameTopupUrl,
    // Set from Telegram, not here.
    partsHours: before.partsHours,
    partsDays: before.partsDays,
    partsNote: before.partsNote,
    aiCustomers: before.aiCustomers,
    pickupOnly: before.pickupOnly,
  });
  await prisma.business.update({ where: { id: user.businessId }, data: { shopSlug: body.slug } });
  await saveOnlineShop(user.businessId, cfg);
  await audit(prisma, { businessId: user.businessId, userId: user.id, action: "online_shop.settings", module: "settings", after: { ...cfg, slug: body.slug } });
  return json({ ...cfg, slug: body.slug });
});
