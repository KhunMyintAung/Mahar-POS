import { z } from "zod";
import { json, parseBody } from "@/lib/api";
import { withReportAccess } from "@/lib/reportAccess";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { isOffDayDate, markOffDay, OFF_DAYS_KEY } from "@/lib/offDays";
import { loadOffDays } from "@/services/offDayService";

/** The shop's weekly schedule and explicit date overrides. off=true closes, off=false
 *  opens, off=null resumes automatic detection. Report viewers read; owners alone write. */
export const GET = withReportAccess("report.view", async ({ user }) => json(await loadOffDays(user.businessId)));

const schema = z.object({
  weekly: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  date: z.string().refine(isOffDayDate, "Use a valid calendar date (YYYY-MM-DD)").optional(),
  off: z.boolean().nullable().optional(),
}).refine((body) => (body.date !== undefined) === (body.off !== undefined), "Send date and off together")
  .refine((body) => body.weekly !== undefined || body.date !== undefined, "Choose a weekly schedule or a date override");

export const PUT = withReportAccess("settings.manage", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  let cfg = await loadOffDays(user.businessId);
  if (body.weekly) cfg = { ...cfg, weekly: [...new Set(body.weekly)].sort() };
  if (body.date && body.off !== undefined) cfg = markOffDay(cfg, body.date, body.off);
  const value = JSON.stringify(cfg);
  await prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { businessId_key: { businessId: user.businessId, key: OFF_DAYS_KEY } },
      create: { businessId: user.businessId, key: OFF_DAYS_KEY, value },
      update: { value },
    });
    await audit(tx, {
      businessId: user.businessId, userId: user.id, action: "UPDATE", module: "settings",
      resourceType: "SystemSetting", resourceId: OFF_DAYS_KEY, after: body,
    });
  });
  return json(cfg);
});
