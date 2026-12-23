import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { audit } from "@/lib/audit";
import { todayBusinessDate } from "@/lib/dates";
import { destroyAllSessions } from "@/lib/auth";

const schema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(30).optional(),
  position: z.string().trim().max(60).optional(),
  salary: z.string().optional(),
  attendanceBonus: z.string().optional(),
  deposit: z.string().optional(),
  leaveDaysPerYear: z.number().int().min(0).max(366).optional(),
  leaveDaysPerMonth: z.number().int().min(0).max(31).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  userId: z.string().optional().or(z.literal("")),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  nrc: z.string().trim().max(40).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
  address: z.string().trim().max(200).optional(),
  emergencyContact: z.string().trim().max(120).optional(),
  payAccount: z.string().trim().max(120).optional(),
  note: z.string().trim().max(280).optional(),
  active: z.boolean().optional(),
});

/** Edits a member of staff; switching one off keeps their history. */
export const PATCH = withAuth("staff.manage", async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  const before = await prisma.staff.findFirst({ where: { id: params.id, businessId: user.businessId } });
  if (!before) throw new ApiError(404, "Staff not found");
  const s = await prisma.staff.update({
    where: { id: before.id },
    data: {
      name: body.name,
      phone: body.phone === undefined ? undefined : body.phone || null,
      position: body.position === undefined ? undefined : body.position || null,
      salary: body.salary === undefined ? undefined : toMinor(body.salary || "0"),
      attendanceBonus: body.attendanceBonus === undefined ? undefined : toMinor(body.attendanceBonus || "0"),
      deposit: body.deposit === undefined ? undefined : toMinor(body.deposit || "0"),
      leaveDaysPerYear: body.leaveDaysPerYear,
      leaveDaysPerMonth: body.leaveDaysPerMonth,
      startDate: body.startDate === undefined ? undefined : body.startDate || null,
      userId: body.userId === undefined ? undefined : body.userId || null,
      note: body.note === undefined ? undefined : body.note || null,
      nrc: body.nrc === undefined ? undefined : body.nrc || null,
      dateOfBirth: body.dateOfBirth === undefined ? undefined : body.dateOfBirth || null,
      address: body.address === undefined ? undefined : body.address || null,
      emergencyContact: body.emergencyContact === undefined ? undefined : body.emergencyContact || null,
      payAccount: body.payAccount === undefined ? undefined : body.payAccount || null,
      // Switching someone off without a leaving date keeps today as their last day.
      endDate: body.endDate !== undefined ? body.endDate || null
        : body.active === false && before.active && !before.endDate ? todayBusinessDate()
        : body.active === true && !before.active ? null
        : undefined,
      active: body.active,
    },
  });
  await audit(prisma, {
    businessId: user.businessId, userId: user.id, action: "UPDATE", module: "staff", resourceType: "Staff", resourceId: s.id,
    before: { name: before.name, salary: before.salary, active: before.active }, after: { name: s.name, salary: s.salary, active: s.active },
  });
  // Offboarding: switching staff off also closes their linked login at once (sessions
  // revoked), unless it is the actor or an Owner. History rows stay untouched.
  if (body.active === false && before.active && s.userId && s.userId !== user.id) {
    const linked = await prisma.user.findFirst({
      where: { id: s.userId, businessId: user.businessId },
      select: { id: true, role: { select: { name: true } } },
    });
    if (linked && linked.role.name !== "Owner") {
      await prisma.user.update({ where: { id: linked.id }, data: { active: false } });
      await destroyAllSessions(linked.id);
      await audit(prisma, {
        businessId: user.businessId, userId: user.id, action: "UPDATE", module: "users",
        resourceType: "User", resourceId: linked.id, after: { active: false, reason: "staff offboarded" },
      });
    }
  }
  return json(s);
});
