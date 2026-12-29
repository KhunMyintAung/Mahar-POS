import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { MAX_IMAGES, MAX_IMAGE_BYTES, decodeImageDataUrl } from "@/lib/onlineShop";
import { itemImageRef, normalizeExternalImageUrl } from "@/lib/itemImageUrl";

async function ownItem(businessId: string, id: string) {
  const item = await prisma.item.findUnique({ where: { id }, select: { id: true, businessId: true, deletedAt: true } });
  if (!item || item.businessId !== businessId || item.deletedAt) throw new ApiError(404, "ပစ္စည်း မတွေ့ပါ။ စာမျက်နှာကို ပြန်ဖွင့်ပြီး ထပ်ကြိုးစားပါ။");
  return item;
}

const patchSchema = z.object({
  onlineVisible: z.boolean({ error: "Online တွင် ပြမည်/မပြမည် မမှန်ပါ။" }).optional(),
  description: z.string({ error: "ဖော်ပြချက် မမှန်ပါ။" }).max(1000, "ဖော်ပြချက် ရှည်လွန်းပါသည်။ စာလုံး ၁၀၀၀ ထက် မပိုပါနှင့်။").optional(),
});

/** Show or hide an item online, and the words under its photos. */
export const PATCH = withAuth("item.manage", async ({ req, user, params }) => {
  const body = await parseBody(req, patchSchema);
  await ownItem(user.businessId, params.id);
  const item = await prisma.item.update({
    where: { id: params.id },
    data: { onlineVisible: body.onlineVisible, description: body.description },
    select: { id: true, onlineVisible: true, description: true },
  });
  return json(item);
});

const imageSchema = z.object({
  dataUrl: z.string({ error: "ဓာတ်ပုံ မမှန်ပါ။" })
    .max(Math.ceil(MAX_IMAGE_BYTES * 1.4) + 100, "ဓာတ်ပုံ အရွယ်အစား ကြီးလွန်းပါသည်။ ပိုသေးသော ပုံ ရွေးပါ။")
    .optional(),
  // Link only, no bytes stored: Google Drive share link / Sheet cell link / https image.
  imageUrl: z.string({ error: "ပုံ link မမှန်ပါ။" }).trim().min(1).max(2048, "ပုံ link ရှည်လွန်းပါသည်။").optional(),
}).refine((b) => Boolean(b.dataUrl) !== Boolean(b.imageUrl), { error: "ဓာတ်ပုံ သို့မဟုတ် ပုံ link တစ်ခု ပေးပါ။" });

/** Add a photo (a data URL the browser has already resized): { dataUrl } with a JPEG,
 *  PNG or WebP of at most MAX_IMAGE_BYTES, up to MAX_IMAGES per item. The bytes must
 *  really be the format the data URL claims (decodeImageDataUrl). Answers 201 { id };
 *  the photo itself is served from /api/public/item-image/<id>. */
export const POST = withAuth("item.manage", async ({ req, user, params }) => {
  const { dataUrl, imageUrl } = await parseBody(req, imageSchema);
  await ownItem(user.businessId, params.id);
  const externalUrl = imageUrl ? normalizeExternalImageUrl(imageUrl) : null;
  if (imageUrl && !externalUrl) throw new ApiError(422, "ပုံ link မမှန်ပါ။ Google Drive share link (anyone with the link) သို့မဟုတ် https ပုံ link ထည့်ပါ။ Sheet link သက်သက်က ပုံ မဟုတ်ပါ။");
  const decoded = dataUrl ? decodeImageDataUrl(dataUrl) : null;
  if (dataUrl && !decoded) throw new ApiError(422, "JPEG, PNG သို့မဟုတ် WebP ဓာတ်ပုံသာ တင်ပါ။");
  if (decoded && decoded.data.length > MAX_IMAGE_BYTES) throw new ApiError(422, "ဓာတ်ပုံ အရွယ်အစား ကြီးလွန်းပါသည်။ ပိုသေးသော ပုံ ရွေးပါ။");
  // The item row is locked while counting, so two uploads at once cannot both pass
  // the limit or take the same place in line.
  const image = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${params.id} FOR UPDATE`;
    const existing = await tx.itemImage.findMany({ where: { itemId: params.id }, select: { sort: true } });
    if (existing.length >= MAX_IMAGES) throw new ApiError(422, `ပစ္စည်းတစ်ခုလျှင် ဓာတ်ပုံ အများဆုံး ${MAX_IMAGES} ပုံသာ တင်နိုင်ပါသည်။`);
    const sort = existing.reduce((max, i) => Math.max(max, i.sort), -1) + 1;
    return tx.itemImage.create({
      data: externalUrl
        ? { businessId: user.businessId, itemId: params.id, url: externalUrl, sort }
        : { businessId: user.businessId, itemId: params.id, mime: decoded!.mime, data: decoded!.data, sort },
      select: { id: true, url: true },
    });
  });
  return json(itemImageRef(image), { status: 201 });
});
