import { withAuth, json, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { isValidMonth, todayBusinessDate } from "@/lib/dates";
import { heldBalances, payroll } from "@/services/staffService";
import { leaveSummaryFor } from "@/services/leaveService";
import { isShopOwner } from "@/lib/permissions";

/** My Salary: a staff member's own figures from their own login — this month's salary,
 *  absent days and the deposit balance still held. Only the staff record linked to this
 *  login (Staff.userId) is ever returned; nobody else's pay is in the answer. The Owner
 *  never gets My Salary, even when their login is linked to a staff record. */
export const GET = withAuth(null, async ({ req, user }) => {
  if (isShopOwner(user)) throw new ApiError(404, "This login is not linked to a staff record");
  const month = new URL(req.url).searchParams.get("month") || todayBusinessDate().slice(0, 7);
  if (!isValidMonth(month)) throw new ApiError(422, "Invalid month");
  const staff = await prisma.staff.findFirst({
    where: { businessId: user.businessId, userId: user.id },
    select: {
      id: true, name: true, position: true, salary: true, attendanceBonus: true,
      deposit: true, startDate: true, active: true,
    },
  });
  if (!staff) throw new ApiError(404, "This login is not linked to a staff record");

  const [rows, balances, payments, returns, attendance, leave] = await Promise.all([
    payroll(user.businessId, month),
    heldBalances(prisma, user.businessId),
    prisma.staffSalaryPayment.findMany({
      where: { businessId: user.businessId, staffId: staff.id, voidedAt: null },
      orderBy: { month: "desc" },
      take: 24,
      select: {
        id: true, month: true, baseSalary: true, absentDays: true, absentDeduction: true,
        advanceDeduction: true, commission: true, bonus: true, attendanceBonus: true,
        otherDeduction: true, deposit: true, net: true, createdAt: true,
      },
    }),
    prisma.staffDepositReturn.findMany({
      where: { businessId: user.businessId, staffId: staff.id, voidedAt: null },
      orderBy: { date: "desc" },
      take: 50,
      select: { id: true, amount: true, date: true, note: true },
    }),
    prisma.staffAttendance.findMany({
      where: { businessId: user.businessId, staffId: staff.id, date: { gte: `${month}-01`, lte: `${month}-31` } },
      orderBy: { date: "asc" },
      select: { date: true, status: true },
    }),
    leaveSummaryFor(prisma, user.businessId, staff.id, month),
  ]);
  const row = rows.find((r: Awaited<ReturnType<typeof payroll>>[number]) => r.staff.id === staff.id) ?? null;
  const balance = balances.get(staff.id) ?? {
    kept: 0n, bonus: 0n, profit: 0n, returned: 0n, returnedProfit: 0n,
    held: 0n, profitHeld: 0n, free: 0n, months: 0, firstMonth: null,
  };

  return json({
    month,
    staff,
    // This month, worked out the same way payroll does; `payment` is set once paid.
    current: row && {
      present: row.present, absent: row.absent, half: row.half, leave: row.leave,
      absentDays: row.absentDays, absentDeduction: row.absentDeduction,
      advance: row.advance, commission: row.commission,
      attendanceBonus: row.attendanceBonus, deposit: row.deposit,
      grossBase: row.grossBase, net: row.net, guarantee: row.guarantee,
      payment: row.payment && {
        id: row.payment.id, month: row.payment.month, net: row.payment.net,
        absentDays: row.payment.absentDays, deposit: row.payment.deposit,
      },
    },
    attendance,
    leave,
    // The deposit balance: shown until withdrawn, withdrawable at any time.
    deposit: {
      kept: balance.kept, bonus: balance.bonus, profit: balance.profit,
      withdrawn: balance.returned, balance: balance.held,
    },
    payments,
    withdrawals: returns,
  });
});
