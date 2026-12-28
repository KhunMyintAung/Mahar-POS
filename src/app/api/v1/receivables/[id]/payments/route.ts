import { z } from "zod";
import { withAuth, json, parseBody } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { collectReceivable } from "@/services/creditService";
import { todayBusinessDate } from "@/lib/dates";
import { clientRefSchema, isDuplicateAttempt, priorAttempt, recordAttempt } from "@/lib/idempotency";

const schema = z.object({
  amount: z.string().min(1),
  walletId: z.string().min(1),
  date: z.string().optional(),
  notes: z.string().optional(),
  clientRef: clientRefSchema,
});

export const POST = withAuth("credit.collect", async ({ req, user, params }) => {
  const body = await parseBody(req, schema);
  const alreadyMade = async () => {
    const prior = await priorAttempt("credit.collect", user.businessId, body.clientRef);
    if (!prior?.refId) return null;
    const done = await prisma.receivablePayment.findFirst({ where: { id: prior.refId, receivableId: params.id } });
    return done && json({ ...done, duplicate: true });
  };
  const replay = await alreadyMade();
  if (replay) return replay;
  let payment;
  try {
    payment = await prisma.$transaction(async (tx) => {
      const made = await collectReceivable(tx, {
        receivableId: params.id,
        amount: toMinor(body.amount),
        walletId: body.walletId,
        date: body.date ?? todayBusinessDate(),
        notes: body.notes,
        userId: user.id,
        businessId: user.businessId,
      });
      await recordAttempt(tx, "credit.collect", user.businessId, body.clientRef, made.id);
      return made;
    });
  } catch (error) {
    if (body.clientRef && isDuplicateAttempt(error)) {
      const replay = await alreadyMade();
      if (replay) return replay;
    }
    throw error;
  }
  return json(payment, { status: 201 });
});
