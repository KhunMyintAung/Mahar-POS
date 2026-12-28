import { ApiError } from "@/lib/api";
import { prisma, type Tx } from "@/lib/prisma";
import { idempotencyKey } from "@/lib/idempotencyKey";

export { clientRefSchema, idempotencyKey, isDuplicateAttempt } from "@/lib/idempotencyKey";

/** Duplicate-transaction guard for the app's own API.
 *
 *  The client names each attempt with a `clientRef` (a UUID it keeps until the
 *  attempt succeeds, so a double tap, a retry after a lost reply, or a resend
 *  on a weak line all carry the same ref). The first send records the ref in
 *  ClientOp inside the same transaction as the money/stock write; a repeat
 *  finds that row and answers with the record already made, writing nothing.
 *  Two sends racing: only one can insert the ClientOp key, the loser's whole
 *  transaction rolls back and it answers with the winner's record.
 *
 *  Keys are namespaced by kind + business, so the same ref used for a
 *  different kind of transaction (or by another shop) never collides.
 *  Without a clientRef there is no dedupe — older clients keep working. */
/** The ClientOp row an earlier send of this attempt made, or null. */
export async function priorAttempt(kind: string, businessId: string, clientRef: string | undefined) {
  if (!clientRef) return null;
  const row = await prisma.clientOp.findUnique({
    where: { clientRef: idempotencyKey(kind, businessId, clientRef) },
  });
  if (!row) return null;
  if (row.businessId !== businessId || row.kind !== kind) {
    throw new ApiError(409, "This reference was already used for a different transaction; please try again");
  }
  return row;
}

/** Claim the attempt inside the write transaction (unique key = race guard). */
export async function recordAttempt(
  tx: Tx, kind: string, businessId: string, clientRef: string | undefined, refId: string,
) {
  if (!clientRef) return;
  await tx.clientOp.create({
    data: { clientRef: idempotencyKey(kind, businessId, clientRef), businessId, kind, refId },
  });
}

