import { z } from "zod";
import { withAuth, json, parseBody } from "@/lib/api";
import { decideLeave } from "@/services/leaveService";

const schema = z.object({ approve: z.boolean() });

/** Admin approves or rejects a leave request. Approving marks the days LEAVE. */
export const PATCH = withAuth("staff.manage", async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  const row = await decideLeave({ businessId: user.businessId, userId: user.id, requestId: params.id, approve: body.approve });
  return json(row);
});
