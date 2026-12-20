import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { ORDER_STATUSES, canTransitionOrder } from "@/lib/onlineShop";

const schema = z.object({
  status: z.enum(ORDER_STATUSES, { error: "အော်ဒါ အခြေအနေ မမှန်ပါ။" }),
  /** The POS sale the order was rung up as. Required to complete: the sale is what
   *  takes the stock off the shelf, an order on its own never moves stock. */
  saleId: z.string({ error: "အရောင်း မမှန်ပါ။" }).min(1, "အရောင်း မမှန်ပါ။").optional(),
});

/** Move an order along: NEW → CONFIRMED → COMPLETED (rung up in POS) or CANCELLED.
 *  Closed orders stay closed, nothing goes back to NEW, and one sale closes one order. */
export const PATCH = withAuth("sale.create", async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  const order = await prisma.onlineOrder.findUnique({ where: { id: params.id } });
  if (!order || order.businessId !== user.businessId) throw new ApiError(404, "အော်ဒါ မတွေ့ပါ။");
  if (!canTransitionOrder(order.status, body.status)) {
    throw new ApiError(409, order.status === "COMPLETED" || order.status === "CANCELLED"
      ? "ဒီအော်ဒါ ပိတ်ပြီးသားဖြစ်ပါသည်။"
      : "အော်ဒါ အခြေအနေကို ဒီလို ပြောင်း၍ မရပါ။");
  }
  if (body.status === "COMPLETED" && !body.saleId) {
    throw new ApiError(422, "အော်ဒါ ပြီးစီးကြောင်း မှတ်ရန် POS တွင် အရင် ရောင်းချပါ။");
  }
  if (body.status !== "COMPLETED" && body.saleId) {
    throw new ApiError(422, "အရောင်းကို ပြီးစီးသော အော်ဒါနှင့်သာ ချိတ်နိုင်ပါသည်။");
  }
  if (body.saleId) {
    const sale = await prisma.sale.findUnique({ where: { id: body.saleId }, select: { businessId: true } });
    if (!sale || sale.businessId !== user.businessId) throw new ApiError(404, "အရောင်း မတွေ့ပါ။");
    const linked = await prisma.onlineOrder.findFirst({
      where: { businessId: user.businessId, saleId: body.saleId, id: { not: order.id } },
      select: { id: true },
    });
    if (linked) throw new ApiError(409, "ဒီအရောင်းကို အခြားအော်ဒါနှင့် ချိတ်ထားပြီးပါပြီ။");
  }
  // Only from the status just read, so two taps at once cannot both move the order
  // (the second would otherwise re-close it, possibly with another sale).
  const moved = await prisma.onlineOrder.updateMany({
    where: { id: order.id, businessId: user.businessId, status: order.status },
    data: { status: body.status, ...(body.saleId ? { saleId: body.saleId } : {}) },
  });
  if (moved.count === 0) throw new ApiError(409, "အော်ဒါ အခြေအနေ ပြောင်းသွားပါပြီ။ ပြန်ဖွင့်ပြီး စစ်ပါ။");
  const updated = await prisma.onlineOrder.findUnique({ where: { id: order.id }, include: { lines: true } });
  await audit(prisma, {
    businessId: user.businessId, userId: user.id, action: `online_order.${body.status.toLowerCase()}`, module: "sales",
    resourceType: "OnlineOrder", resourceId: order.id, before: { status: order.status }, after: { status: body.status, saleId: body.saleId },
  });
  return json(updated);
});
