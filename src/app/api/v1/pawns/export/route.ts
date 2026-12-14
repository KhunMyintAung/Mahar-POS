import { NextResponse } from "next/server";
import { ApiError, withAuth } from "@/lib/api";
import { branchScope } from "@/lib/auth";
import { minorToDecimalString } from "@/lib/money";
import { pawnBalance, pawnInterestDue } from "@/lib/pawnTerms";
import { prisma } from "@/lib/prisma";
import { buildXlsx } from "@/lib/xlsx";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";

// Excel keeps 15 significant digits. Preserve exceptionally large balances as text.
function excelMoney(amount: bigint) {
  return amount < 1_000_000_000_000_000n ? Number(amount) / 100 : minorToDecimalString(amount);
}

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
        "Closed date", "Currency", "Market value", "Principal", "Interest paid", "Remaining interest", "Prepaid interest",
        "Interest added to balance", "Remaining principal",
        "Early redemption (%)", "Early redemption days", "Monthly interest (%)", "Term days",
        "Maximum advance (%)", "Pawn terms"],
      ...pawns.map((pawn) => [
        pawn.txnNo, pawn.branch.name, pawn.customerName, pawn.customerPhone, pawn.itemName, pawn.serial,
        pawn.condition, pawn.date, pawn.dueDate, pawn.graceUntil, pawn.status, pawn.closedDate, pawn.currency,
        excelMoney(pawn.marketValue), excelMoney(pawn.principal),
        pawn.interestPaid === null ? null : excelMoney(pawn.interestPaid),
        pawn.status === "ACTIVE" ? excelMoney(pawnInterestDue(pawn)) : 0, excelMoney(pawn.interestCredit),
        excelMoney(pawn.capitalizedInterest),
        pawn.status === "ACTIVE" ? excelMoney(pawnBalance(pawn)) : 0,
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
