import { NextResponse } from "next/server";
import { ApiError, withAuth } from "@/lib/api";
import { branchScope } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { buildXlsx } from "@/lib/xlsx";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";

export const GET = withAuth("pawn.manage", async ({ req, user }) => {
  await requireEnabledPawnTerms(user.businessId);
  const id = req.nextUrl.searchParams.get("id");
  const pawns = await prisma.pawn.findMany({
    where: { businessId: user.businessId, ...branchScope(user), ...(id === null ? {} : { id }) },
    include: { branch: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (id !== null && pawns.length === 0) throw new ApiError(404, "Pawn not found");

  const file = buildXlsx([{
    name: "Pawn items",
    decimalNumbers: true,
    rows: [
      ["Pawn number", "Branch", "Customer", "Customer phone", "Item", "IMEI or serial number",
        "Condition and faults found", "Date", "Redemption deadline", "Extended deadline", "Status",
        "Closed date", "Currency", "Market value", "Principal", "Interest paid", "Remaining principal",
        "Early redemption (%)", "Early redemption days", "Monthly interest (%)", "Term days",
        "Maximum advance (%)", "Pawn terms"],
      ...pawns.map((pawn) => [
        pawn.txnNo, pawn.branch.name, pawn.customerName, pawn.customerPhone, pawn.itemName, pawn.serial,
        pawn.condition, pawn.date, pawn.dueDate, pawn.graceUntil, pawn.status, pawn.closedDate, pawn.currency,
        Number(pawn.marketValue) / 100, Number(pawn.principal) / 100,
        pawn.interestPaid === null ? null : Number(pawn.interestPaid) / 100,
        pawn.status === "ACTIVE" ? Number(pawn.principal) / 100 : 0,
        pawn.earlyRateBps / 100, pawn.earlyDays, pawn.monthlyRateBps / 100, pawn.termDays,
        pawn.advanceLimitBps === null ? null : pawn.advanceLimitBps / 100, pawn.termsNote,
      ]),
    ],
  }]);
  const filename = (id === null ? "pawn-items" : pawns[0].txnNo).replace(/[^a-zA-Z0-9_-]/g, "_");
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${filename}.xlsx"`,
      "cache-control": "private, no-store",
    },
  });
});
