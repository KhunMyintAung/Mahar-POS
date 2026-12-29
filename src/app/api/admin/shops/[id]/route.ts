import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { isAdminRequest } from "@/lib/adminAccess";
import { extendProUntil, isValidProExtension } from "@/lib/plan";

export const dynamic = "force-dynamic";

/** Lock or unlock a whole shop: every account in it is switched off (and signed out) or
 *  back on. Nothing in the shop is deleted. Admin only. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdminRequest())) return NextResponse.json({ ok: false, error: "Not allowed" }, { status: 403 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { locked?: unknown };
  if (typeof body.locked !== "boolean") return NextResponse.json({ ok: false, error: "locked must be true or false" }, { status: 422 });
  const business = await prisma.business.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!business) return NextResponse.json({ ok: false, error: "Shop not found" }, { status: 404 });
  await prisma.$transaction(async (tx) => {
    await tx.user.updateMany({ where: { businessId: id, deletedAt: null }, data: { active: !body.locked } });
    if (body.locked) await tx.authSession.deleteMany({ where: { user: { businessId: id } } });
    await audit(tx, { businessId: id, action: body.locked ? "LOCK" : "UNLOCK", module: "admin", resourceType: "Business", resourceId: id, after: { locked: body.locked, by: "admin portal" } });
  });
  return NextResponse.json({ ok: true, data: { id, locked: body.locked } });
}

/** Records a Pro payment: extends the shop's Pro by exactly `proMonths` months plus
 *  `proDays` days from whichever is later — now or its current Pro end — so paying early
 *  never loses days. Both 0 ends Pro now (back to Free). Admin only. The audit row is the
 *  extension history the shop itself can see (date extended, length, new end date).
 *  `paidBadge` marks whether the shop bought this time (paid outside the slip flow,
 *  e.g. KPay direct): only bought shops carry the paid badge, so a free/granted
 *  extension must send paidBadge:false. Sent alone (no proMonths), it only flips the
 *  badge mark without touching the plan dates — the correction path for a shop whose
 *  purchase was recorded as a plain extension, or a granted shop wrongly badged. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdminRequest())) return NextResponse.json({ ok: false, error: "Not allowed" }, { status: 403 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { proMonths?: unknown; proDays?: unknown; paidBadge?: unknown };
  if (body.paidBadge !== undefined && typeof body.paidBadge !== "boolean") {
    return NextResponse.json({ ok: false, error: "paidBadge must be true or false" }, { status: 422 });
  }
  // Badge-mark correction only: no extension, plan dates untouched.
  if (body.proMonths === undefined && typeof body.paidBadge === "boolean") {
    const shop = await prisma.business.findUnique({ where: { id }, select: { id: true, paidBadge: true } });
    if (!shop) return NextResponse.json({ ok: false, error: "Shop not found" }, { status: 404 });
    await prisma.$transaction(async (tx) => {
      await tx.business.update({ where: { id }, data: { paidBadge: body.paidBadge as boolean } });
      await audit(tx, { businessId: id, action: "UPDATE", module: "admin", resourceType: "Business", resourceId: id,
        before: { paidBadge: shop.paidBadge },
        after: { paidBadge: body.paidBadge, by: "admin portal" } });
    });
    return NextResponse.json({ ok: true, data: { id, paidBadge: body.paidBadge } });
  }
  const months = body.proMonths;
  const days = body.proDays ?? 0;
  if (typeof months !== "number" || typeof days !== "number" || !isValidProExtension(months, days)) {
    return NextResponse.json({ ok: false, error: "proMonths (0-120) and proDays (0-366) must be whole numbers" }, { status: 422 });
  }
  const business = await prisma.business.findUnique({ where: { id }, select: { id: true, name: true, proUntil: true } });
  if (!business) return NextResponse.json({ ok: false, error: "Shop not found" }, { status: 404 });
  const now = new Date();
  // months 0 ends Pro now (back to Free); otherwise add on from whichever is later.
  const proUntil: Date = months === 0 && days === 0 ? now : extendProUntil(business.proUntil, months, now, days);
  // Ending the plan clears the paid mark; extending sets it from the operator's
  // bought/free choice, and an old client that sends nothing leaves it as it was.
  const paidBadge = months === 0 && days === 0 ? false
    : typeof body.paidBadge === "boolean" ? body.paidBadge : undefined;
  await prisma.$transaction(async (tx) => {
    await tx.business.update({ where: { id }, data: { proUntil, ...(paidBadge === undefined ? {} : { paidBadge }) } });
    await audit(tx, { businessId: id, action: "UPDATE", module: "admin", resourceType: "Business", resourceId: id,
      before: { proUntil: business.proUntil?.toISOString() ?? null },
      after: { proMonths: months, proDays: days, proUntil: proUntil.toISOString(), ...(paidBadge === undefined ? {} : { paidBadge }), by: "admin portal" } });
  });
  return NextResponse.json({ ok: true, data: { id, proUntil, ...(paidBadge === undefined ? {} : { paidBadge }) } });
}
