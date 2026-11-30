import { z } from "zod";
import { withAuth, json, parseBody, ApiError, pagination } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { todayBusinessDate } from "@/lib/dates";
import { audit } from "@/lib/audit";
import { can } from "@/lib/auth";
import { postLedger } from "@/services/walletService";

export const GET = withAuth("wallet.view", async ({ req, user }) => {
  const { skip, take, page, pageSize } = pagination(req);
  const walletId = req.nextUrl.searchParams.get("walletId") || undefined;
  const where = { businessId: user.businessId, ...(walletId ? { walletId } : {}) };
  const [items, total] = await Promise.all([
    prisma.walletReconciliation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip, take,
    }),
    prisma.walletReconciliation.count({ where }),
  ]);
  return json({ items, total, page, pageSize });
});

const schema = z.object({
  walletId: z.string().min(1),
  countedBalance: z.string().min(1),
  date: z.string().optional(),
  notes: z.string().optional(),
  /** Also correct the wallet's balance to the counted amount (needs wallet.adjust). */
  correct: z.boolean().optional(),
});

export const POST = withAuth("wallet.reconcile", async ({ req, user }) => {
  const body = await parseBody(req, schema);
  const wallet = await prisma.wallet.findUnique({ where: { id: body.walletId } });
  if (!wallet || wallet.businessId !== user.businessId) throw new ApiError(404, "Wallet not found");

  const counted = toMinor(body.countedBalance);
  if (body.correct && !can(user, "wallet.adjust")) throw new ApiError(403, "Correcting a balance needs the wallet adjust permission");
  const rec = await prisma.$transaction(async (tx) => {
    // Read inside the transaction so the difference is against the balance right now.
    const fresh = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    const difference = counted - fresh.currentBalance;
    const r = await tx.walletReconciliation.create({
      data: {
        businessId: user.businessId,
        walletId: wallet.id,
        systemBalance: fresh.currentBalance,
        countedBalance: counted,
        difference,
        date: body.date ?? todayBusinessDate(),
        notes: body.correct && difference !== 0n ? [body.notes, "Balance corrected"].filter(Boolean).join(" · ") : body.notes,
        reconciledById: user.id,
      },
    });
    if (body.correct && difference !== 0n) {
      await postLedger(tx, {
        businessId: user.businessId,
        walletId: wallet.id,
        direction: difference > 0n ? "DEBIT" : "CREDIT",
        amount: difference > 0n ? difference : -difference,
        refType: "ADJUSTMENT",
        refId: r.id,
        description: `Reconcile ${r.date}${body.notes ? `: ${body.notes}` : ""}`,
        createdById: user.id,
        allowNegative: true,
      });
    }
    await audit(tx, {
      businessId: user.businessId, userId: user.id, branchId: wallet.branchId,
      action: "CREATE", module: "wallet", resourceType: "WalletReconciliation", resourceId: r.id,
      after: { system: fresh.currentBalance, counted, difference, corrected: Boolean(body.correct && difference !== 0n) },
    });
    return r;
  });
  return json(rec, { status: 201 });
});
