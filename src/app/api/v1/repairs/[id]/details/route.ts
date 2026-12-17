import { z } from "zod";
import { withRepairAuth, json, parseBody } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toMinor } from "@/lib/money";
import { autoCorrectName } from "@/lib/autoCorrect";
import { PRIORITIES, updateRepairDetails } from "@/services/repairService";
import { normalizeCostItems } from "@/lib/repairCostItems";
import { isDuplicateOp, offlineOpSchema, priorOp, recordOp } from "@/lib/offlineOp";

/** Correct intake details and internal job costs without collecting or spending money. */

// An empty string clears an optional field; a required one must stay filled.
const optional = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === "" ? null : v)).optional();

const schema = z.object({
  customerName: optional(120),
  customerPhone: optional(40),
  deviceBrand: z.string().trim().min(1).max(60).transform(autoCorrectName).optional(),
  deviceModel: z.string().trim().min(1).max(80).transform(autoCorrectName).optional(),
  imei: optional(40),
  accessories: optional(300),
  problem: z.string().trim().min(1).max(500).optional(),
  intakeCondition: optional(500),
  priority: z.enum(PRIORITIES).optional(),
  estimatedCost: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  partsCost: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  costItems: z.array(z.object({
    id: z.string().trim().max(40).optional(),
    name: z.string().trim().min(1).max(120),
    amount: z.string().regex(/^\d+(\.\d+)?$/),
  })).max(40).optional(),
  promisedAt: z.string().trim().optional(),
  notes: optional(500),
  technicianName: optional(80),
  offline: offlineOpSchema.optional(),
});

export const PATCH = withRepairAuth("repair.update", async ({ req, user, params }) => {
  const { offline, ...body } = await parseBody(req, schema);
  const sameJob = () => prisma.repairJob.findFirst({ where: { id: params.id, businessId: user.businessId } });
  if (await priorOp(user.businessId, offline)) return json(await sameJob());
  let job;
  try {
    job = await prisma.$transaction(async (tx) => {
      const changed = await updateRepairDetails(tx, {
      businessId: user.businessId,
      userId: user.id,
      jobId: params.id,
      details: {
        ...body,
        estimatedCost: body.estimatedCost === undefined ? undefined : toMinor(body.estimatedCost),
        partsCost: body.partsCost === undefined ? undefined : toMinor(body.partsCost),
        costItems: body.costItems === undefined ? undefined : normalizeCostItems(body.costItems),
        promisedAt: body.promisedAt === undefined ? undefined : body.promisedAt ? new Date(body.promisedAt) : null,
      },
      });
      await recordOp(tx, user.businessId, "repair.details", offline, changed.id);
      return changed;
    });
  } catch (error) {
    if (offline && isDuplicateOp(error)) return json(await sameJob());
    throw error;
  }
  return json(job);
});
