import { withAuth, json, pagination } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { undoOffer } from "@/lib/auditUndoOffer";

export const GET = withAuth("audit.view", async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const { skip, take, page, pageSize } = pagination(req, 50);
  const where = {
    businessId: user.businessId,
    ...(sp.get("module") ? { module: sp.get("module")! } : {}),
    ...(sp.get("action") ? { action: sp.get("action")! } : {}),
    ...(sp.get("userId") ? { userId: sp.get("userId")! } : {}),
  };
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { user: { select: { name: true, username: true } } },
      skip, take,
    }),
    prisma.auditLog.count({ where }),
  ]);
  const candidates = user.roleName === "Owner" ? logs.filter((log) => undoOffer(log).can) : [];
  const reversals = candidates.length ? await prisma.auditLog.findMany({
    where: {
      businessId: user.businessId, action: "UNDO",
      OR: candidates.map(({ id }) => ({ after: { contains: `"undoOf":"${id}"` } })),
    },
    select: { after: true },
  }) : [];
  const undone = reversals.flatMap(({ after }) => {
    try {
      const id = (JSON.parse(after ?? "{}") as { undoOf?: unknown }).undoOf;
      return typeof id === "string" ? [id] : [];
    } catch {
      return [];
    }
  });
  return json({ logs, total, page, pageSize, undone });
});
