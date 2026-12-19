import { Prisma } from "@prisma/client";
import { withAuth, json } from "@/lib/api";
import { canSeeCost } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { computeDayExpense, computeDayIncome, computeDaySummary } from "@/services/summaryService";
import { businessCurrency } from "@/services/currencyService";
import { todayBusinessDate } from "@/lib/dates";
import { EXPIRY_WARN_DAYS } from "@/lib/expiry";
import { loadRepairFlow, paidTotals } from "@/services/repairProfitService";
import { moduleAccessFromStored } from "@/lib/moduleAccess";
import { repairFinancialTotals } from "@/lib/repairAccounting";

export const GET = withAuth("dashboard.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const date = sp.get("date") ?? todayBusinessDate();
  const branchId = sp.get("branchId");

  const branchIds = branchId
    ? [branchId]
    : user.allBranches
      ? undefined
      : user.branchIds;

  // The two point lookups everything else keys off, together: the shop's currency
  // (summary, income and expense each used to look it up again) and its menu
  // switches (read here once, for both the mini-mart and repair blocks below).
  const [currency, moduleSetting] = await Promise.all([
    businessCurrency(user.businessId),
    prisma.systemSetting.findUnique({
      where: { businessId_key: { businessId: user.businessId, key: "modules" } },
      select: { value: true },
    }),
  ]);

  let miniMartEnabled = true;
  if (moduleSetting) {
    try {
      miniMartEnabled = JSON.parse(moduleSetting.value).miniMartEnabled === true;
    } catch {
      miniMartEnabled = true;
    }
  }
  const costs = canSeeCost(user.permissions);
  const repairService = costs && moduleAccessFromStored(moduleSetting?.value).features.repair;

  // Still on the shelf and past, or within a month of, its best-before date; soonest first.
  const soon = new Date(`${todayBusinessDate()}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + EXPIRY_WARN_DAYS);

  // Summary, income, expense, the till block and the repair block's reads wait on
  // none of each other, so they all go at once instead of in five rounds. Income
  // sums the day's sales itself (one more aggregate) rather than waiting for the
  // till block's total.
  const [summary, raw, expense, posReads, serviceReads] = await Promise.all([
    computeDaySummary(prisma, user.businessId, date, branchIds, currency),
    computeDayIncome(prisma, user.businessId, date, branchIds, undefined, currency),
    computeDayExpense(prisma, user.businessId, date, branchIds, currency),
    miniMartEnabled
      ? Promise.all([
          prisma.sale.aggregate({
            where: {
              businessId: user.businessId, deletedAt: null, status: "COMPLETED", date,
              ...(branchIds ? { branchId: { in: branchIds } } : {}),
            },
            _sum: { total: true, profit: true },
            _count: true,
          }),
          // Only the items a warning can be about: a low-stock threshold to fall
          // under, or a best-before date near enough to warn of. The shelf's value
          // (below) is summed in the database, so the whole catalogue no longer
          // travels here to be added up.
          prisma.item.findMany({
            where: {
              businessId: user.businessId, deletedAt: null, active: true,
              OR: [
                { trackStock: true, minStock: { gt: 0 } },
                { expiresAt: { lte: soon } },
              ],
            },
            select: {
              id: true, name: true, minStock: true, trackStock: true, expiresAt: true,
              stockLevels: {
                where: branchIds ? { branchId: { in: branchIds } } : undefined,
                select: { quantity: true },
              },
            },
          }),
          // Two figures, because a shop asks two different questions of the same
          // shelf: what it paid for what is sitting there, and what that becomes
          // if it all sells. Negative stock is ignored rather than subtracted —
          // an oversold line is a counting error, not money owed back, and letting
          // it eat into the total hides the error twice over. An item's quantity
          // is its total across the branches in scope, clamped the same way.
          branchIds && branchIds.length === 0
            ? Promise.resolve([{ stockCost: 0n, stockRetail: 0n, stockItems: 0 }])
            : prisma.$queryRaw<{ stockCost: bigint; stockRetail: bigint; stockItems: number }[]>`
                SELECT COALESCE(SUM(qty * cost), 0)::bigint AS "stockCost",
                       COALESCE(SUM(qty * retail), 0)::bigint AS "stockRetail",
                       COUNT(*)::int AS "stockItems"
                FROM (
                  SELECT SUM(sl.quantity) AS qty, i."costPrice" AS cost, i."sellingPrice" AS retail
                  FROM "Item" i
                  JOIN "StockLevel" sl ON sl."itemId" = i.id
                  WHERE i."businessId" = ${user.businessId} AND i."deletedAt" IS NULL AND i.active
                    ${branchIds ? Prisma.sql`AND sl."branchId" IN (${Prisma.join(branchIds)})` : Prisma.empty}
                  GROUP BY i.id, i."costPrice", i."sellingPrice"
                  HAVING SUM(sl.quantity) > 0
                ) shelf`,
        ])
      : null,
    repairService
      ? Promise.all([
          paidTotals(user.businessId, date, branchIds),
          loadRepairFlow(user.businessId),
          prisma.category.findMany({ where: { businessId: user.businessId, type: "EXPENSE", systemKey: "DAILY_SERVICE" }, select: { name: true } }),
        ])
      : null,
  ]);
  const income = { sales: raw.sales, service: raw.service, topup: raw.topup, other: raw.other, total: raw.total, lines: raw.lines };

  let pos;
  if (posReads) {
    const [salesAgg, warnItems, shelf] = posReads;
    const withQty = warnItems.map((it) => ({
      ...it,
      qty: it.stockLevels.reduce((a, l) => a + l.quantity, 0),
    }));

    const lowStock = withQty
      .filter((it) => it.trackStock && it.minStock > 0 && it.qty < it.minStock)
      .map((it) => ({ id: it.id, name: it.name, minStock: it.minStock, qty: it.qty }));

    const expiring = withQty
      .filter((it) => it.expiresAt && it.qty > 0 && it.expiresAt <= soon)
      .sort((a, b) => a.expiresAt!.getTime() - b.expiresAt!.getTime())
      .map((it) => ({ id: it.id, name: it.name, qty: it.qty, expiresAt: it.expiresAt!.toISOString().slice(0, 10) }));

    // Profit and what the shelf cost stay with those who may see costs (null for the rest).
    pos = {
      salesCount: salesAgg._count,
      salesTotal: salesAgg._sum.total ?? 0n,
      salesProfit: costs ? salesAgg._sum.profit ?? 0n : null,
      lowStock,
      expiring,
      stockCost: costs ? shelf[0].stockCost : null,
      stockRetail: shelf[0].stockRetail,
      stockItems: shelf[0].stockItems,
    };
  }

  // Repair income and profit, for those who may see costs, worked out as the report does:
  // income is repairs paid that day plus service income put in as Other income; what comes off
  // is that day's Daily Service Expense (parts bought for repairs, and other repair costs) and,
  // for a shop buying parts per job, the parts cost typed in on each job paid.
  let service: { charge: bigint; parts: bigint; expense: bigint; profit: bigint; otherIncome: bigint } | null = null;
  if (serviceReads) {
    const [jobs, flow, serviceCats] = serviceReads;
    const names = new Set(serviceCats.map((c) => c.name.toLowerCase()));
    const spent = expense.lines.filter((l) => names.has(l.label.toLowerCase())).reduce((t, l) => t + l.amount, 0n);
    const financial = repairFinancialTotals(flow, { collected: raw.service - raw.serviceIncome, dailyIncome: raw.serviceIncome, dailyExpense: spent, jobParts: jobs.parts });
    service = { charge: financial.income, parts: jobs.parts, expense: financial.expense, profit: financial.profit, otherIncome: raw.serviceIncome };
  }

  return json({
    date, summary, pos, income, expense,
    ...(service ? { service } : {}),
  });
});
