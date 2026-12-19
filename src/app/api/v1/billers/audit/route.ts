import { withAuth, json, pagination, ApiError } from "@/lib/api";
import { branchScope } from "@/lib/auth";
import { isValidBusinessDate, todayBusinessDate } from "@/lib/dates";
import { billerAuditList, billerBalanceReport } from "@/services/billerAuditService";

/** Balance audit trail + opening→closing report for a date range. */
export const GET = withAuth("biller.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const today = todayBusinessDate();
  const from = sp.get("from") ?? `${today.slice(0, 8)}01`;
  const to = sp.get("to") ?? today;
  if (!isValidBusinessDate(from) || !isValidBusinessDate(to) || from > to) {
    throw new ApiError(422, "Choose a valid date range");
  }
  const { skip, take, page, pageSize } = pagination(req, 20);
  const base = {
    businessId: user.businessId,
    branchWhere: branchScope(user),
    from,
    to,
    billerId: sp.get("billerId") || undefined,
  };
  const [audit, report] = await Promise.all([
    billerAuditList({ ...base, kind: sp.get("kind") || undefined, q: sp.get("q") || undefined, skip, take }),
    billerBalanceReport(base),
  ]);
  const ser = (r: object) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));
  return json({
    from,
    to,
    rows: audit.rows,
    total: audit.total,
    page,
    pageSize,
    report: report.rows.map(ser),
    totals: ser(report.totals),
  });
});
