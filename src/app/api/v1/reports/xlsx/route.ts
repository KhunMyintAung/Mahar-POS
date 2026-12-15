import { NextResponse } from "next/server";
import { reportBranchIds, withReportAccess } from "@/lib/reportAccess";
import { buildXlsx } from "@/lib/xlsx";
import { reportSheets, resolvePeriod } from "@/lib/reportSheets";
import { standardReportSheets } from "@/lib/standardReportSheets";
import { buildReport } from "@/services/reportService";

/** Download either the standard finance workbook or the shop's customized summary. */
export const GET = withReportAccess("report.export", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const p = resolvePeriod(sp.get("period"), sp.get("date"), sp.get("from"), sp.get("to"));
  const branchIds = reportBranchIds(user, sp.get("branchId"));
  const report = await buildReport(user.businessId, p.from, p.to, branchIds);
  const standard = sp.get("format") === "standard";
  const file = buildXlsx(standard ? standardReportSheets(report) : reportSheets(report, "download"));
  const name = standard ? "standard-report" : "report";
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}-${p.label.replace(/[^0-9A-Za-z-]+/g, "_")}.xlsx"`,
    },
  });
});
