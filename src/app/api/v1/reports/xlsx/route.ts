import { NextResponse } from "next/server";
import { withReportAccess } from "@/lib/reportAccess";
import { buildXlsx } from "@/lib/xlsx";
import { reportSheets, resolvePeriod } from "@/lib/reportSheets";
import { buildReport } from "@/services/reportService";

/** The report as an Excel workbook: Grand Report, daily (or monthly) summary and stock. */
export const GET = withReportAccess("report.export", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const p = resolvePeriod(sp.get("period"), sp.get("date"), sp.get("from"), sp.get("to"));
  const branchId = sp.get("branchId");
  const branchIds = branchId ? [branchId] : user.allBranches ? undefined : user.branchIds;
  const report = await buildReport(user.businessId, p.from, p.to, branchIds);
  const file = buildXlsx(reportSheets(report, "download"));
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="report-${p.label.replace(/[^0-9A-Za-z-]+/g, "_")}.xlsx"`,
    },
  });
});
