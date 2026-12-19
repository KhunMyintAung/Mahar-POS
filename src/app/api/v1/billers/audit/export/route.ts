import { NextResponse } from "next/server";
import { ApiError, withAuth } from "@/lib/api";
import { branchScope } from "@/lib/auth";
import { isValidBusinessDate, todayBusinessDate } from "@/lib/dates";
import { minorToDecimalString } from "@/lib/money";
import { buildCsv } from "@/lib/csv";
import { buildXlsx, type Sheet } from "@/lib/xlsx";
import { BILLER_KIND_LABEL_MM } from "@/lib/billerAudit";
import { billerAuditList, billerBalanceReport, type BillerAuditRow } from "@/services/billerAuditService";
import type { BillerReportRow } from "@/lib/billerAudit";

const money = (v: bigint) =>
  v < 1_000_000_000_000_000n && v > -1_000_000_000_000_000n ? Number(v) / 100 : minorToDecimalString(v);

/** Biller balance report + audit trail as CSV or Excel. */
export const GET = withAuth("biller.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const today = todayBusinessDate();
  const from = sp.get("from") ?? `${today.slice(0, 8)}01`;
  const to = sp.get("to") ?? today;
  if (!isValidBusinessDate(from) || !isValidBusinessDate(to) || from > to) {
    throw new ApiError(422, "Choose a valid date range");
  }
  const format = sp.get("format") === "csv" ? "csv" : "xlsx";
  const base = {
    businessId: user.businessId,
    branchWhere: branchScope(user),
    from,
    to,
    billerId: sp.get("billerId") || undefined,
  };
  const [report, audit] = await Promise.all([
    billerBalanceReport(base),
    billerAuditList({ ...base, skip: 0, take: 10000 }),
  ]);

  const reportSheet: Sheet = {
    name: "လက်ကျန် အစီရင်ခံစာ",
    decimalNumbers: true,
    autoFilter: true,
    boldRows: [report.rows.length + 1],
    rows: [
      ["Biller", "အစလက်ကျန်", "ဖြည့်ခြင်း", "ရောင်းချခြင်း", "ကော်မရှင်", "ပြင်ဆင်ခြင်း",
        "ငွေဝင်", "ငွေထွက်", "အမြတ်", "အကြိမ်ရေ", "အဆုံးလက်ကျန်", "လက်ရှိလက်ကျန်"],
      ...report.rows.map((r: BillerReportRow) => [
        r.name, money(r.opening), money(r.topups), money(r.sales), money(r.commission),
        money(r.adjustments), money(r.cashIn), money(r.cashOut), money(r.profit),
        r.count, money(r.closing), money(r.currentBalance),
      ]),
      ["စုစုပေါင်း", money(report.totals.opening), money(report.totals.topups), money(report.totals.sales),
        money(report.totals.commission), money(report.totals.adjustments), money(report.totals.cashIn),
        money(report.totals.cashOut), money(report.totals.profit), report.totals.count,
        money(report.totals.closing), money(report.totals.currentBalance)],
    ],
  };
  const auditSheet: Sheet = {
    name: "Audit မှတ်တမ်း",
    decimalNumbers: true,
    autoFilter: true,
    rows: [
      ["ရက်စွဲ အချိန်", "နံပါတ်", "Biller", "အမျိုးအစား", "ပြောင်းလဲမှု", "မတိုင်မီ လက်ကျန်",
        "ပြီးနောက် လက်ကျန်", "ငွေသား", "ကော်မရှင်", "အမြတ်", "ငွေအကောင့်", "လုပ်သူ", "မှတ်ချက်", "အခြေအနေ"],
      ...audit.rows.map((r: BillerAuditRow) => [
        r.createdAt, r.txnNo, r.billerName, BILLER_KIND_LABEL_MM[r.kind] ?? r.kind,
        money(BigInt(r.delta)), money(BigInt(r.balanceBefore)), money(BigInt(r.balanceAfter)),
        money(BigInt(r.cashAmount)), money(BigInt(r.commission)), money(BigInt(r.profit)),
        r.walletName ?? "", r.actor ?? "", r.note ?? "",
        r.voidedAt ? `ပယ်ဖျက်ပြီး${r.voidReason ? ` · ${r.voidReason}` : ""}` : "",
      ]),
    ],
  };

  const filename = `biller-balance-${from}-to-${to}`;
  if (format === "csv") {
    return new NextResponse(buildCsv([reportSheet, auditSheet]), {
      headers: {
        "content-type": "text/csv;charset=utf-8",
        "content-disposition": `attachment; filename="${filename}.csv"`,
        "cache-control": "private, no-store",
      },
    });
  }
  return new NextResponse(new Uint8Array(buildXlsx([reportSheet, auditSheet])), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${filename}.xlsx"`,
      "cache-control": "private, no-store",
    },
  });
});
