import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { isAdminRequest } from "@/lib/adminAccess";
import { notifyAuditFeed } from "@/lib/telegramNotify";
import { extendProUntil } from "@/lib/plan";
import { addDonation, removeDonation } from "@/lib/community";

/** The id a payment's entry has in the Top Donations list (max 40 characters there). */
const donationId = (paymentId: string) => `pro-${paymentId}`;
/** Today's date in Myanmar, as the list's YYYY-MM-DD. */
const todayYangon = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Yangon" });

export const dynamic = "force-dynamic";

/** The operator reviews a Basic Plan payment. "approve" extends the shop's Basic Plan by the payment's months
 *  (from whichever is later — now or its current end) and turns Basic Plan on; "reject" records a reason;
 *  "void" undoes a mistaken approval, putting the shop's Basic Plan back to the date it had before.
 *  approve/reject act only on a waiting payment; void acts only on an approved one. Admin only. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdminRequest())) return NextResponse.json({ ok: false, error: "Not allowed" }, { status: 403 });
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; note?: unknown };
  const action = body.action;
  if (action !== "approve" && action !== "reject" && action !== "void") {
    return NextResponse.json({ ok: false, error: "action must be approve, reject, or void" }, { status: 422 });
  }
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;

  const payment = await prisma.proPayment.findUnique({
    where: { id },
    include: { business: { select: { id: true, name: true, proUntil: true, proTier: true } } },
  });
  if (!payment) return NextResponse.json({ ok: false, error: "Payment not found" }, { status: 404 });

  const now = new Date();
  const businessId = payment.business.id;

  // Undo a mistaken approval: put the shop's Basic Plan back to the date kept when it was approved.
  if (action === "void") {
    if (payment.status !== "APPROVED") {
      return NextResponse.json({ ok: false, error: "Only an approved payment can be voided" }, { status: 409 });
    }
    const restored = payment.revertProUntil ?? now; // no stored date (older row) → end Basic Plan now
    await prisma.$transaction(async (tx) => {
      // The date and the level the shop had before the approval, both put back.
      await tx.business.update({ where: { id: businessId }, data: { proUntil: restored, proTier: payment.revertProTier } });
      await tx.proPayment.update({ where: { id }, data: { status: "VOIDED", note, reviewedAt: now } });
      // No longer a payment, so it comes off the Top Donations list too.
      await removeDonation(tx, donationId(id));
      await audit(tx, { businessId, action: "UPDATE", module: "admin", resourceType: "ProPayment", resourceId: id, after: { status: "VOIDED", note, proUntil: restored.toISOString(), by: "admin portal" } });
    });
    notifyAuditFeed(businessId,
      `A Basic Plan payment was reversed${note ? ` — ${note}` : ""}. Please contact the shop that gave you Mahar POS if this is unexpected.`,
      undefined, undefined, { url: "/settings?upgrade=1", perm: "settings.manage" });
    return NextResponse.json({ ok: true, data: { id, status: "VOIDED", proUntil: restored } });
  }

  if (payment.status !== "PENDING") {
    return NextResponse.json({ ok: false, error: "This payment has already been reviewed" }, { status: 409 });
  }

  if (action === "reject") {
    await prisma.$transaction(async (tx) => {
      await tx.proPayment.update({ where: { id }, data: { status: "REJECTED", note, reviewedAt: now } });
      await audit(tx, { businessId, action: "UPDATE", module: "admin", resourceType: "ProPayment", resourceId: id, after: { status: "REJECTED", note, by: "admin portal" } });
    });
    notifyAuditFeed(businessId,
      `Basic Plan payment could not be confirmed${note ? ` — ${note}` : ""}. Please check and submit again.`,
      undefined, undefined, { url: "/settings?upgrade=1", perm: "settings.manage" });
    return NextResponse.json({ ok: true, data: { id, status: "REJECTED" } });
  }

  // approve — keep the Basic Plan end date it had, so a later void can put it back exactly.
  const proUntil = extendProUntil(payment.business.proUntil, payment.months, now);
  await prisma.$transaction(async (tx) => {
    await tx.business.update({ where: { id: businessId }, data: { proUntil, proTier: payment.tier } });
    await tx.proPayment.update({ where: { id }, data: { status: "APPROVED", note, reviewedAt: now, revertProUntil: payment.business.proUntil ?? null, revertProTier: payment.business.proTier ?? null } });
    // An approved payment is listed among the Top Donations on the About page (the amount is the
    // plan's price in kyat, so a baht payment ranks by what the plan is worth; the baht is in the note).
    await addDonation(tx, {
      id: donationId(id),
      name: payment.business.name.trim().slice(0, 80) || "Shop",
      amount: Math.round(payment.amountMinor / 100),
      method: payment.method === "PROMPAY" ? "PromptPay" : "KBZ Pay",
      date: todayYangon(),
      note: `${payment.tier === "FULL" ? "Fully Access" : "Basic Plan"}, ${payment.months} month${payment.months === 1 ? "" : "s"}${payment.method === "PROMPAY" && payment.amountThb != null ? ` (${payment.amountThb} THB)` : ""}`,
    });
    await audit(tx, { businessId, action: "UPDATE", module: "admin", resourceType: "ProPayment", resourceId: id, after: { status: "APPROVED", tier: payment.tier, months: payment.months, proUntil: proUntil.toISOString(), by: "admin portal" } });
  });
  notifyAuditFeed(businessId,
    `${payment.tier === "FULL" ? "Fully Access" : "Basic Plan"} is on — ${payment.months} month${payment.months === 1 ? "" : "s"} added. Your plan runs to ${proUntil.toLocaleDateString("en-GB")}. Thank you!`,
    undefined, undefined, { url: "/settings?upgrade=1", perm: "settings.manage" });
  return NextResponse.json({ ok: true, data: { id, status: "APPROVED", proUntil } });
}
