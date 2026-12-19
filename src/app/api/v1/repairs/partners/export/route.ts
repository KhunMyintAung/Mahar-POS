import { NextResponse } from "next/server";
import { ApiError, parseBody, withAuth } from "@/lib/api";
import { partnerExportSchema, partnerShopSheets } from "@/lib/partnerShopExport";
import { buildXlsx } from "@/lib/xlsx";
import { requirePartnerShops } from "@/services/partnerPortalService";

export const POST = withAuth("repair.view", async ({ req, user }) => {
  if (!user.permissions.includes("report.export")) throw new ApiError(403, "You do not have permission to export reports");
  await requirePartnerShops(user.businessId);
  const body = await parseBody(req, partnerExportSchema);
  const file = buildXlsx(partnerShopSheets(body));
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": 'attachment; filename="partner-repairs.xlsx"',
      "cache-control": "private, no-store",
    },
  });
});
