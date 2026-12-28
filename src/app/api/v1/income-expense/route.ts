import { z } from "zod";
import { withAuth, json, parseBody, ApiError, pagination } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { branchScope, canAccessBranch, can } from "@/lib/auth";
import { toMinor } from "@/lib/money";
import { todayBusinessDate, isValidBusinessDate } from "@/lib/dates";
import { otherDayProblem } from "@/lib/backdate";
import { notifyAuditFeed, incomeExpenseNotice } from "@/lib/telegramNotify";
import { createIncomeExpenseEntry } from "@/services/incomeExpenseService";
import { clientRefSchema, isDuplicateAttempt, priorAttempt, recordAttempt } from "@/lib/idempotency";

export const GET = withAuth(null, async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const requestedType = sp.get("type");
  const canRead =
    can(user, "income_expense.view") ||
    (requestedType === "WITHDRAW" && can(user, "wallet.withdraw"));
  if (!canRead) throw new ApiError(403, "You do not have permission to view these records");

  const { skip, take, page, pageSize } = pagination(req, 50);
  // ?status=REVERSED lists the cancelled entries instead: the history of what was cancelled.
  const cancelled = sp.get("status") === "REVERSED";
  const where = {
    businessId: user.businessId,
    deletedAt: null,
    status: cancelled ? "REVERSED" : "COMPLETED",
    ...branchScope(user),
    ...(requestedType ? { type: requestedType } : {}),
    ...(sp.get("date") ? { date: sp.get("date")! } : {}),
  };
  const query = sp.get("q")?.trim().slice(0, 160);
  const match = query ? { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const } : null;
  const matchingSuppliers = match ? await prisma.contact.findMany({
    where: { businessId: user.businessId, name: match },
    select: { id: true },
  }) : [];
  const listWhere = match ? {
    ...where,
    OR: [
      { txnNo: match }, { categoryName: match }, { description: match }, { reference: match },
      { supplierId: { in: matchingSuppliers.map(({ id }) => id) } },
    ],
  } : where;
  const [items, total, incomeAgg, expenseAgg, withdrawAgg, withdrawGroups] = await Promise.all([
    prisma.incomeExpense.findMany({ where: listWhere, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take }),
    prisma.incomeExpense.count({ where: listWhere }),
    prisma.incomeExpense.aggregate({ where: { ...where, type: "INCOME", status: "COMPLETED" }, _sum: { amount: true } }),
    prisma.incomeExpense.aggregate({ where: { ...where, type: "EXPENSE", status: "COMPLETED" }, _sum: { amount: true } }),
    prisma.incomeExpense.aggregate({ where: { ...where, type: "WITHDRAW", status: "COMPLETED" }, _sum: { amount: true } }),
    prisma.incomeExpense.groupBy({
      by: ["currency"],
      where: { ...where, type: "WITHDRAW", status: "COMPLETED" },
      _sum: { amount: true },
      orderBy: { currency: "asc" },
    }),
  ]);
  const supplierIds = [...new Set(items.map((it) => it.supplierId).filter(Boolean))] as string[];
  const suppliers = supplierIds.length
    ? await prisma.contact.findMany({ where: { id: { in: supplierIds }, businessId: user.businessId }, select: { id: true, name: true } })
    : [];
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
  // Who cancelled each one, when and why, from the audit log.
  const cancels = cancelled && items.length
    ? await prisma.auditLog.findMany({
        where: { businessId: user.businessId, action: "REVERSE", resourceType: "IncomeExpense", resourceId: { in: items.map((it) => it.id) } },
        select: { resourceId: true, reason: true, createdAt: true, user: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const cancelOf = new Map<string, (typeof cancels)[number]>();
  for (const c of cancels) if (c.resourceId && !cancelOf.has(c.resourceId)) cancelOf.set(c.resourceId, c);
  return json({
    items: items.map((it) => {
      const c = cancelOf.get(it.id);
      return {
        ...it,
        supplierName: it.supplierId ? supplierName.get(it.supplierId) : undefined,
        ...(cancelled ? { cancelledAt: c?.createdAt ?? it.updatedAt, cancelledBy: c?.user?.name, cancelReason: c?.reason } : {}),
      };
    }),
    total, page, pageSize,
    totals: {
      income: incomeAgg._sum.amount ?? 0n,
      expense: expenseAgg._sum.amount ?? 0n,
      withdraw: withdrawAgg._sum.amount ?? 0n,
      withdrawByCurrency: withdrawGroups.map((group) => ({
        currency: group.currency,
        amount: group._sum.amount ?? 0n,
      })),
    },
  });
});

const schema = z.object({
  type: z.enum(["INCOME", "EXPENSE", "WITHDRAW"]),
  branchId: z.string().min(1),
  categoryName: z.string().optional(),
  amount: z.string().min(1),
  walletId: z.string().min(1),
  date: z.string().refine(isValidBusinessDate).default(todayBusinessDate),
  reference: z.string().optional(),
  description: z.string().optional(),
  supplierId: z.string().optional(),
  clientRef: clientRefSchema,
});

export const POST = withAuth(null, async ({ req, user }) => {
  const body = await parseBody(req, schema);
  const requiredPerm = body.type === "WITHDRAW" ? "wallet.withdraw" : "income_expense.create";
  if (!can(user, requiredPerm)) {
    throw new ApiError(403, "You do not have permission to perform this action");
  }
  if (!canAccessBranch(user, body.branchId)) throw new ApiError(403, "No access to this branch");
  const dateProblem = otherDayProblem(user.roleName, body.date, todayBusinessDate());
  if (dateProblem) throw new ApiError(403, dateProblem);
  const amount = toMinor(body.amount);

  const alreadyMade = async () => {
    const prior = await priorAttempt("income.expense", user.businessId, body.clientRef);
    if (!prior?.refId) return null;
    const done = await prisma.incomeExpense.findFirst({ where: { id: prior.refId, businessId: user.businessId } });
    return done && json({ ...done, duplicate: true });
  };
  const replay = await alreadyMade();
  if (replay) return replay;
  let item;
  try {
  item = await prisma.$transaction(async (tx) => {
    const made = await createIncomeExpenseEntry(tx, {
      businessId: user.businessId,
      branchId: body.branchId,
      userId: user.id,
      type: body.type,
      categoryName: body.categoryName,
      amount,
      walletId: body.walletId,
      date: body.date,
      reference: body.reference,
      description: body.description,
      supplierId: body.supplierId || undefined,
    });
    await recordAttempt(tx, "income.expense", user.businessId, body.clientRef, made.id);
    return made;
  });
  } catch (error) {
    if (body.clientRef && isDuplicateAttempt(error)) {
      const replay = await alreadyMade();
      if (replay) return replay;
    }
    throw error;
  }
  notifyAuditFeed(
    user.businessId,
    incomeExpenseNotice({
      txnNo: item.txnNo,
      type: item.type,
      categoryName: item.categoryName ?? "Withdrawal",
      amount: item.amount,
      currency: item.currency,
      createdByName: user.name,
      description: item.description,
    }), undefined, user.id
  );
  return json(item, { status: 201 });
});
