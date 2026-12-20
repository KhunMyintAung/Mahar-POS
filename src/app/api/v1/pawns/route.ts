import { z } from "zod";
import { ApiError, json, pagination, parseBody, withAuth } from "@/lib/api";
import { branchScope } from "@/lib/auth";
import { addDays, isValidBusinessDate, todayBusinessDate } from "@/lib/dates";
import { prisma } from "@/lib/prisma";
import { acceptPawn } from "@/services/pawnService";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";

const amount = z.string().trim().regex(/^\d{1,13}(?:\.\d{1,2})?$/);
const intake = z.object({
  id: z.uuid(),
  customerName: z.string().trim().min(1).max(120),
  customerPhone: z.string().trim().max(40).optional(),
  itemName: z.string().trim().min(1).max(140),
  serial: z.string().trim().max(80).optional(),
  condition: z.string().trim().min(1).max(1500),
  marketValue: amount,
  principal: amount,
  dueDate: z.string().refine((date) => isValidBusinessDate(date) && addDays(date, 0) === date, "Enter a valid date").optional(),
  walletId: z.string().trim().min(1).optional(),
  payouts: z.array(z.object({ walletId: z.string().trim().min(1), amount })).min(1).max(2).optional(),
  quotedTerms: z.string().max(6500),
});

export const GET = withAuth("pawn.manage", async ({ req, user }) => {
  const terms = await requireEnabledPawnTerms(user.businessId);
  const { page, pageSize, skip, take } = pagination(req);
  const mode = req.nextUrl.searchParams.get("status");
  const q = req.nextUrl.searchParams.get("q")?.trim().slice(0, 120);
  const where = {
    businessId: user.businessId,
    ...branchScope(user),
    ...(mode === "all" ? {} : { status: mode === "REDEEMED" || mode === "FORFEITED" ? mode : "ACTIVE" }),
    ...(q ? { OR: ["txnNo", "customerName", "customerPhone", "itemName", "serial"].map((key) => ({ [key]: { contains: q, mode: "insensitive" as const } })) } : {}),
  };
  const [rows, total, wallets] = await Promise.all([
    prisma.pawn.findMany({ where, skip, take, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    prisma.pawn.count({ where }),
    prisma.wallet.findMany({
      where: { businessId: user.businessId, active: true, deletedAt: null, branchId: { not: null, ...branchScope(user).branchId } },
      select: { id: true, name: true, currency: true, branchId: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return json({ rows, wallets, page, pageSize, total, today: todayBusinessDate(), terms });
});

export const POST = withAuth("pawn.manage", async ({ req, user }) => {
  const body = await parseBody(req, intake);
  const terms = await requireEnabledPawnTerms(user.businessId);
  if (body.quotedTerms !== JSON.stringify(terms)) throw new ApiError(409, "Pawn terms changed. Check the updated terms and try again.");
  return json(await acceptPawn(user, body, terms), { status: 201 });
});
