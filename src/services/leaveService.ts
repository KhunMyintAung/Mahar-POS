import { prisma, type Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { isValidBusinessDate } from "@/lib/dates";
import { leaveDates, leaveRangeError, leaveSummary, type LeaveSummary } from "@/lib/leaveMath";

export type { LeaveSummary };

type Db = typeof prisma | Tx;

/** A staff member's leave picture: allowance the admin set, days used (attendance
 *  LEAVE), days pending, and what is left this month and this year. */
export async function leaveSummaryFor(db: Db, businessId: string, staffId: string, month: string): Promise<LeaveSummary> {
  const staff = await db.staff.findFirst({
    where: { id: staffId, businessId },
    select: { leaveDaysPerYear: true, leaveDaysPerMonth: true },
  });
  if (!staff) throw new ApiError(404, "Staff not found");
  const year = month.slice(0, 4);
  const [used, pending] = await Promise.all([
    db.staffAttendance.findMany({
      where: { businessId, staffId, status: "LEAVE", date: { gte: `${year}-01-01`, lte: `${year}-12-31` } },
      select: { date: true },
    }),
    db.staffLeaveRequest.findMany({
      where: { businessId, staffId, status: "PENDING", endDate: { gte: `${year}-01-01` }, startDate: { lte: `${year}-12-31` } },
      select: { startDate: true, endDate: true },
    }),
  ]);
  return leaveSummary({
    perYear: staff.leaveDaysPerYear, perMonth: staff.leaveDaysPerMonth, month,
    usedDates: used.map((u: { date: string }) => u.date),
    pendingDates: pending.flatMap((p: { startDate: string; endDate: string }) => leaveDates(p.startDate, p.endDate)),
  });
}

async function checkRange(db: Db, businessId: string, staffId: string, dates: string[], exceptRequestId?: string) {
  if (!dates.length) throw new ApiError(422, "Pick the leave dates");
  if (dates.length > 62) throw new ApiError(422, "Leave is at most 62 days at a time");
  const staff = await db.staff.findFirst({
    where: { id: staffId, businessId },
    select: { leaveDaysPerYear: true, leaveDaysPerMonth: true, active: true },
  });
  if (!staff) throw new ApiError(404, "Staff not found");
  if (!staff.active) throw new ApiError(422, "This staff member has left");
  const years = [...new Set(dates.map((d) => d.slice(0, 4)))];
  const [used, pending, clash, paid] = await Promise.all([
    db.staffAttendance.findMany({
      where: { businessId, staffId, status: "LEAVE", date: { gte: `${years[0]}-01-01`, lte: `${years[years.length - 1]}-12-31` } },
      select: { date: true },
    }),
    db.staffLeaveRequest.findMany({
      where: {
        businessId, staffId, status: "PENDING",
        ...(exceptRequestId ? { id: { not: exceptRequestId } } : {}),
        endDate: { gte: dates[0] }, startDate: { lte: dates[dates.length - 1] },
      },
      select: { startDate: true, endDate: true },
    }),
    db.staffAttendance.findMany({
      where: { businessId, staffId, date: { in: dates }, status: { in: ["ABSENT", "HALF"] } },
      select: { date: true, status: true },
    }),
    db.staffSalaryPayment.findMany({
      where: { businessId, staffId, voidedAt: null, month: { in: [...new Set(dates.map((d) => d.slice(0, 7)))] } },
      select: { month: true },
    }),
  ]);
  // Days already marked LEAVE inside the range are the same leave, not extra days.
  const usedOutside = used.map((u: { date: string }) => u.date).filter((d: string) => !dates.includes(d));
  const pendingAll = await db.staffLeaveRequest.findMany({
    where: {
      businessId, staffId, status: "PENDING",
      ...(exceptRequestId ? { id: { not: exceptRequestId } } : {}),
      endDate: { gte: `${years[0]}-01-01` }, startDate: { lte: `${years[years.length - 1]}-12-31` },
    },
    select: { startDate: true, endDate: true },
  });
  const err = leaveRangeError({
    perYear: staff.leaveDaysPerYear, perMonth: staff.leaveDaysPerMonth, dates,
    usedDates: usedOutside,
    pendingDates: pendingAll.flatMap((p: { startDate: string; endDate: string }) => leaveDates(p.startDate, p.endDate)).filter((d: string) => !dates.includes(d)),
  });
  if (err) throw new ApiError(422, err);
  if (pending.length) throw new ApiError(409, "Leave is already requested for one of these days");
  if (clash.length) throw new ApiError(409, `${clash[0].date} is already marked ${clash[0].status === "HALF" ? "half day" : "absent"}`);
  if (paid.length) throw new ApiError(409, `Salary for ${paid[0].month} was already paid; that month is locked`);
}

/** Staff ask for leave from their own login; it waits for the admin. */
export async function requestLeave(opts: {
  businessId: string; userId: string; staffId: string; startDate: string; endDate: string; reason?: string;
}) {
  if (!isValidBusinessDate(opts.startDate) || !isValidBusinessDate(opts.endDate)) throw new ApiError(422, "Invalid date");
  const dates = leaveDates(opts.startDate, opts.endDate);
  return prisma.$transaction(async (tx: Tx) => {
    await checkRange(tx, opts.businessId, opts.staffId, dates);
    const row = await tx.staffLeaveRequest.create({
      data: {
        businessId: opts.businessId, staffId: opts.staffId,
        startDate: opts.startDate, endDate: opts.endDate, days: dates.length,
        reason: opts.reason || null, createdById: opts.userId,
      },
    });
    await audit(tx, {
      businessId: opts.businessId, userId: opts.userId, action: "CREATE", module: "staff",
      resourceType: "StaffLeaveRequest", resourceId: row.id,
      after: { staffId: opts.staffId, startDate: opts.startDate, endDate: opts.endDate, days: dates.length },
    });
    return row;
  });
}

/** Admin decides. Approving marks every day LEAVE in attendance: paid leave, so no
 *  salary deduction — but the month's no-days-off bonus becomes 0 (payroll rule). */
export async function decideLeave(opts: {
  businessId: string; userId: string; requestId: string; approve: boolean;
}) {
  return prisma.$transaction(async (tx: Tx) => {
    const row = await tx.staffLeaveRequest.findFirst({ where: { id: opts.requestId, businessId: opts.businessId } });
    if (!row) throw new ApiError(404, "Leave request not found");
    if (row.status !== "PENDING") throw new ApiError(409, "This leave was already decided");
    const dates = leaveDates(row.startDate, row.endDate);
    if (opts.approve) {
      await checkRange(tx, opts.businessId, row.staffId, dates, row.id);
      for (const date of dates) {
        await tx.staffAttendance.upsert({
          where: { staffId_date: { staffId: row.staffId, date } },
          create: { businessId: opts.businessId, staffId: row.staffId, date, status: "LEAVE", note: row.reason, createdById: opts.userId },
          update: { status: "LEAVE", note: row.reason },
        });
      }
    }
    const updated = await tx.staffLeaveRequest.update({
      where: { id: row.id },
      data: { status: opts.approve ? "APPROVED" : "REJECTED", decidedById: opts.userId, decidedAt: new Date() },
    });
    await audit(tx, {
      businessId: opts.businessId, userId: opts.userId, action: "UPDATE", module: "staff",
      resourceType: "StaffLeaveRequest", resourceId: row.id,
      before: { status: row.status }, after: { status: updated.status, staffId: row.staffId, startDate: row.startDate, endDate: row.endDate },
    });
    return updated;
  });
}
