import { json } from "@/lib/api";
import { reportBranchIds, withReportAccess } from "@/lib/reportAccess";
import { resolvePeriod } from "@/lib/reportSheets";
import { buildReport } from "@/services/reportService";
import { offDayReport } from "@/services/offDayService";

/** The business report for a day, month, year or range (see reportService). */
export const GET = withReportAccess("report.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const p = resolvePeriod(sp.get("period"), sp.get("date"), sp.get("from"), sp.get("to"));
  const branchIds = reportBranchIds(user, sp.get("branchId"));
  const [report, days] = await Promise.all([
    buildReport(user.businessId, p.from, p.to, branchIds),
    offDayReport(user.businessId, p.from, p.to, branchIds),
  ]);
  return json({ ...report, period: p, days });
});
