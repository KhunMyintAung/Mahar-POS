import { ApiError, json } from "@/lib/api";
import { withReportAccess } from "@/lib/reportAccess";
import { isValidMonth, todayBusinessDate } from "@/lib/dates";
import { buildPawnReport } from "@/services/pawnReportService";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";

export const GET = withReportAccess("pawn.manage", async ({ req, user }) => {
  await requireEnabledPawnTerms(user.businessId);
  const params = req.nextUrl.searchParams;
  const month = params.get("month") ?? todayBusinessDate().slice(0, 7);
  if (!isValidMonth(month)) throw new ApiError(422, "Choose a valid month");
  return json(await buildPawnReport(user, month, params.get("branchId") || undefined));
});
