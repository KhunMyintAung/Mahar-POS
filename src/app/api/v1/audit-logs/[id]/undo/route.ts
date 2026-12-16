import { z } from "zod";
import { withAuth, json, parseBody, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { undoAuditEntry } from "@/services/auditUndoService";

const schema = z.object({ confirm: z.literal(true) });

/** Shop owner only. Confirmation is the request itself: nothing is undone without it. */
export const POST = withAuth("audit.view", async ({ req, user, params }) => {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the shop owner can undo an action.");
  await parseBody(req, schema);
  const result = await prisma.$transaction(
    (tx) => undoAuditEntry(tx, {
      businessId: user.businessId, userId: user.id, logId: params.id,
      branchIds: user.allBranches ? undefined : user.branchIds,
    }),
    { timeout: 30_000 },
  );
  return json(result);
});
