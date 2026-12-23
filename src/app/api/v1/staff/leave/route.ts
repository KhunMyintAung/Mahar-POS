import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { isValidMonth, todayBusinessDate } from "@/lib/dates";
import { leaveSummaryFor, requestLeave } from "@/services/leaveService";

/** Admin leave view: every staff member's allowance, used and remaining days for
 *  ?month= (and its year), plus the leave requests to decide. */
export const GET = withAuth("staff.manage", async ({ req, user }) => {
  const month = new URL(req.url).searchParams.get("month") || todayBusinessDate().slice(0, 7);
  if (!isValidMonth(month)) throw new ApiError(422, "Invalid month");
  const staff = await prisma.staff.findMany({
    where: { businessId: user.businessId, active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, position: true, leaveDaysPerYear: true, leaveDaysPerMonth: true },
  });
  const [summaries, requests] = await Promise.all([
    Promise.all(staff.map((s: { id: string }) => leaveSummaryFor(prisma, user.businessId, s.id, month))),
    prisma.staffLeaveRequest.findMany({
      where: { businessId: user.businessId },
      orderBy: [{ status: "asc" }, { startDate: "desc" }],
      take: 100,
    }),
  ]);
  return json({
    month,
    staff: staff.map((s: (typeof staff)[number], i: number) => ({ ...s, summary: summaries[i] })),
    requests,
  });
});

const schema = z.object({
  staffId: z.string().min(1),
  startDate: z.string(),
  endDate: z.string(),
  reason: z.string().trim().max(200).optional(),
});

/** Admin records leave for a staff member directly (still waits for approval here,
 *  so attendance and allowance stay one path). */
export const POST = withAuth("staff.manage", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  const row = await requestLeave({ businessId: user.businessId, userId: user.id, ...body });
  return json(row, { status: 201 });
});
