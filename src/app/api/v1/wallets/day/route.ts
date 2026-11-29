import { withAuth, json, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { canonicalBusinessDate, todayBusinessDate } from "@/lib/dates";
import { onBusinessDay, sumWalletDay, walletDayFetchRange } from "@/lib/walletDay";

/** Every wallet movement on one business day, across the wallets this user can see, with
 *  the day's totals: money in, money out, transfers between wallets and withdrawals.
 *  ?date=YYYY-MM-DD (today when left out). */
export const GET = withAuth("wallet.view", async ({ req, user }) => {
  const date = canonicalBusinessDate(req.nextUrl.searchParams.get("date") ?? "") ?? todayBusinessDate();
  if (!canonicalBusinessDate(date)) throw new ApiError(422, "Invalid date");
  const range = walletDayFetchRange(date);
  if (!range) throw new ApiError(422, "Invalid date");

  const wallets = await prisma.wallet.findMany({
    where: {
      businessId: user.businessId,
      deletedAt: null,
      ...(user.allBranches ? {} : { OR: [{ branchId: null }, { branchId: { in: user.branchIds } }] }),
    },
    select: { id: true, name: true, currency: true },
  });
  const byId = new Map(wallets.map((w) => [w.id, w]));
  // Same business day the dashboard uses for net cash. A till sale is a debit, so it
  // counts as money in — the cash balance and this card stay on the same day.
  const loaded = await prisma.walletLedgerEntry.findMany({
    where: {
      businessId: user.businessId,
      walletId: { in: wallets.map((w) => w.id) },
      createdAt: range,
    },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: { id: true, walletId: true, direction: true, amount: true, balanceAfter: true, refType: true, description: true, createdAt: true },
  });
  const entries = loaded.filter((entry) => onBusinessDay(entry.createdAt, date));

  const totals = sumWalletDay(entries.map((entry) => ({
    direction: entry.direction as "DEBIT" | "CREDIT",
    amount: entry.amount,
    refType: entry.refType,
    currency: byId.get(entry.walletId)?.currency ?? "MMK",
  })));

  return json({
    date,
    totals,
    entries: entries.map((e) => ({ ...e, walletName: byId.get(e.walletId)?.name ?? "", currency: byId.get(e.walletId)?.currency ?? "MMK" })),
  });
});
