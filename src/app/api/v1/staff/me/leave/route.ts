import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { isValidMonth, todayBusinessDate } from "@/lib/dates";
import { leaveSummaryFor, requestLeave } from "@/services/leaveService";
import { isShopOwner } from "@/lib/permissions";

/** My leave: the staff record linked to this login only. Owner never has My Salary. */
async function myStaff(businessId: string, userId: string) {
  const staff = await prisma.staff.findFirst({
    where: { businessId, userId },
    select: { id: true, name: true, leaveDaysPerYear: true, leaveDaysPerMonth: true },
  });
  if (!staff) throw new ApiError(404, "This login is not linked to a staff record");
  return staff;
}

export const GET = withAuth(null, async ({ req, user }) => {
  if (isShopOwner(user)) throw new ApiError(404, "This login is not linked to a staff record");
  const month = new URL(req.url).searchParams.get("month") || todayBusinessDate().slice(0, 7);
  if (!isValidMonth(month)) throw new ApiError(422, "Invalid month");
  const staff = await myStaff(user.businessId, user.id);
  const [summary, requests] = await Promise.all([
    leaveSummaryFor(prisma, user.businessId, staff.id, month),
    prisma.staffLeaveRequest.findMany({
      where: { businessId: user.businessId, staffId: staff.id },
      orderBy: { startDate: "desc" },
      take: 50,
    }),
  ]);
  return json({ month, staff, summary, requests });
});

const schema = z.object({
  startDate: z.string(),
  endDate: z.string(),
  reason: z.string().trim().max(200).optional(),
});

/** Ask for leave over a date range; the admin approves or rejects it. */
export const POST = withAuth(null, async ({ req, user }) => {
  if (isShopOwner(user)) throw new ApiError(404, "This login is not linked to a staff record");
  const body = await parseBody(req, schema);
  const staff = await myStaff(user.businessId, user.id);
  const row = await requestLeave({ businessId: user.businessId, userId: user.id, staffId: staff.id, ...body });
  return json(row, { status: 201 });
});

const cancelSchema = z.object({ id: z.string().min(1) });

/** Cancel my own request while it is still pending. */
export const PATCH = withAuth(null, async ({ req, user }) => {
  if (isShopOwner(user)) throw new ApiError(404, "This login is not linked to a staff record");
  const body = await parseBody(req, cancelSchema);
  const staff = await myStaff(user.businessId, user.id);
  const row = await prisma.staffLeaveRequest.findFirst({
    where: { id: body.id, businessId: user.businessId, staffId: staff.id },
  });
  if (!row) throw new ApiError(404, "Leave request not found");
  if (row.status !== "PENDING") throw new ApiError(409, "This leave was already decided");
  const updated = await prisma.staffLeaveRequest.update({
    where: { id: row.id },
    data: { status: "CANCELLED", decidedById: user.id, decidedAt: new Date() },
  });
  return json(updated);
});
