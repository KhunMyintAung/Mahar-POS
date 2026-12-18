import { ApiError } from "@/lib/api";
import { canAccessBranch, type AuthUser } from "@/lib/auth";
import { prisma, type Tx } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { PARTNER_REPAIR_PAYMENT, PARTNER_WORKSPACE_PREFIX, partnerWorkspaceInput, partnerSettlementLines, type PartnerSettlementInput, type PartnerSettlementRecord, type PartnerWorkspace, type PartnerWorkspaceInput } from "@/lib/partnerWorkspace";
import { portalKey, portalToken, type PortalRecord } from "./partnerPortalService";
import { businessCurrency } from "./currencyService";
import { postLedger } from "./walletService";

const empty: PartnerWorkspace = { revision: 0, partners: [], jobs: [], receipts: [] };
const scopeKey = (branchId: string) => PARTNER_WORKSPACE_PREFIX + branchId;

export async function requirePartnerBranch(user: AuthUser, branchId: string) {
  if (!branchId || !canAccessBranch(user, branchId)) throw new ApiError(403, "No access to this branch");
  if (!await prisma.branch.findFirst({ where: { id: branchId, businessId: user.businessId, active: true }, select: { id: true } })) {
    throw new ApiError(404, "Branch not found");
  }
}

export async function readPartnerWorkspace(businessId: string, branchId: string) {
  const row = await prisma.systemSetting.findUnique({ where: { businessId_key: { businessId, key: scopeKey(branchId) } } });
  return row ? JSON.parse(row.value) as PartnerWorkspace : empty;
}

async function lockWorkspace(tx: Tx, businessId: string, branchId: string) {
  const key = scopeKey(branchId);
  await tx.$executeRaw`INSERT INTO "SystemSetting" ("id", "businessId", "key", "value", "updatedAt")
    VALUES (${crypto.randomUUID()}, ${businessId}, ${key}, ${JSON.stringify(empty)}, NOW())
    ON CONFLICT ("businessId", "key") DO NOTHING`;
  const [row] = await tx.$queryRaw<{ id: string; value: string }[]>`SELECT "id", "value" FROM "SystemSetting"
    WHERE "businessId" = ${businessId} AND "key" = ${key} FOR UPDATE`;
  return { id: row.id, data: JSON.parse(row.value) as PartnerWorkspace };
}

function checkRevision(data: PartnerWorkspace, revision: number) {
  if (data.revision !== revision) throw new ApiError(409, "Partner records changed. Refresh the page and try again.");
}

export async function savePartnerWorkspace(user: AuthUser, branchId: string, input: PartnerWorkspaceInput) {
  return prisma.$transaction(async (tx) => {
    const row = await lockWorkspace(tx, user.businessId, branchId);
    checkRevision(row.data, input.revision);
    const partnerNames = new Set(input.partners.map(({ name }) => name.toLowerCase()));
    const jobs = new Map(input.jobs.map((job) => [job.no, job]));
    const partnerIds = input.partners.flatMap(({ portalId }) => portalId ? [portalId] : []);
    if (partnerNames.size !== input.partners.length || jobs.size !== input.jobs.length || new Set(partnerIds).size !== partnerIds.length ||
      input.jobs.some((job) => !partnerNames.has(job.shop.toLowerCase()))) throw new ApiError(422, "Invalid Partner records");
    for (const job of row.data.jobs) {
      const next = jobs.get(job.no);
      if (!next || (job.receipt && JSON.stringify(next) !== JSON.stringify(partnerWorkspaceInput.shape.jobs.element.parse(job)))) throw new ApiError(409, "Settled repair records are locked");
    }
    const portalByName = new Map(row.data.partners.map(({ name, portalId }) => [name, portalId]));
    if (input.partners.some(({ name, portalId }) => portalId !== portalByName.get(name)) ||
      row.data.partners.some(({ name, portalId }) => portalId && !input.partners.some((partner) => partner.name === name))) {
      throw new ApiError(422, "Use the Partner Link action to manage links");
    }
    const old = new Map(row.data.jobs.map((job) => [job.no, job.receipt]));
    if (input.jobs.some((job) => job.receipt !== old.get(job.no))) throw new ApiError(422, "Use the settlement action to record payment");
    const data = { ...input, revision: input.revision + 1, receipts: row.data.receipts };
    await tx.systemSetting.update({ where: { id: row.id }, data: { value: JSON.stringify(data) } });
    return data;
  });
}

export async function changePartnerLink(
  user: AuthUser, branchId: string,
  operation: { action: "create"; partner: string; revision: number } | { action: "revoke"; id: string; revision: number },
) {
  const currency = await businessCurrency(user.businessId);
  return prisma.$transaction(async (tx) => {
    const row = await lockWorkspace(tx, user.businessId, branchId);
    const partner = row.data.partners.find((entry) => operation.action === "create" ? entry.name === operation.partner : entry.portalId === operation.id);
    if (!partner) throw new ApiError(404, "Partner not found");
    if (operation.action === "create" && partner.portalId) {
      return { id: partner.portalId, token: portalToken(partner.portalId), workspace: row.data, requests: [], decisions: [], comments: [] };
    }
    checkRevision(row.data, operation.revision);
    const id = operation.action === "create" ? crypto.randomUUID() : operation.id;
    const key = portalKey(id);
    const token = operation.action === "create" ? portalToken(id) : undefined;
    let record: PortalRecord = { branchId, currency, partner: partner.name, rows: [], requests: [], decisions: [] };
    if (operation.action === "create") {
      await tx.systemSetting.create({ data: { businessId: user.businessId, key, value: JSON.stringify(record) } });
    } else {
      const [saved] = await tx.$queryRaw<{ id: string; value: string }[]>`SELECT "id", "value" FROM "SystemSetting"
        WHERE "businessId" = ${user.businessId} AND "key" = ${key} FOR UPDATE`;
      if (saved) {
        record = JSON.parse(saved.value) as PortalRecord;
        await tx.systemSetting.delete({ where: { id: saved.id } });
      }
    }
    const workspace = {
      ...row.data,
      revision: row.data.revision + 1,
      partners: row.data.partners.map((entry) => entry.name === partner.name
        ? { ...entry, portalId: operation.action === "create" ? id : undefined }
        : entry),
    };
    await tx.systemSetting.update({ where: { id: row.id }, data: { value: JSON.stringify(workspace) } });
    return { id, token, workspace, requests: record.requests, decisions: record.decisions, comments: record.comments ?? [] };
  });
}

export async function settlePartnerRepairs(user: AuthUser, branchId: string, input: PartnerSettlementInput) {
  return prisma.$transaction(async (tx) => {
    const row = await lockWorkspace(tx, user.businessId, branchId);
    const previous = row.data.receipts.find((receipt) => receipt.requestId === input.requestId);
    if (previous) {
      if (previous.shop !== input.shop || previous.walletId !== input.walletId ||
        previous.lines.length !== input.jobs.length || !previous.lines.every(({ no }) => input.jobs.includes(no))) {
        throw new ApiError(409, "Payment request already has different details");
      }
      return { workspace: row.data, receipt: previous };
    }
    checkRevision(row.data, input.revision);
    const lines = partnerSettlementLines(row.data.jobs, input.shop, input.jobs);
    if (!lines) throw new ApiError(409, "Only unpaid, collected repairs can be settled");
    const amount = lines.reduce((total, line) => total + BigInt(line.amount), 0n);
    const wallet = await tx.wallet.findFirst({
      where: { id: input.walletId, businessId: user.businessId, branchId, active: true, deletedAt: null },
      select: { id: true, name: true, currency: true },
    });
    const business = await tx.business.findUnique({ where: { id: user.businessId }, select: { currency: true } });
    if (!wallet || wallet.currency !== business?.currency) throw new ApiError(422, "Choose an active branch wallet in the shop currency");
    const id = `PS-${String(row.data.receipts.length + 1).padStart(4, "0")}`;
    const paidAt = new Date();
    const { entry } = await postLedger(tx, {
      businessId: user.businessId, walletId: wallet.id, direction: "DEBIT", amount, refType: PARTNER_REPAIR_PAYMENT,
      refId: input.requestId, description: `${id} · ${input.shop}`, createdById: user.id, createdAt: paidAt,
    });
    const receipt: PartnerSettlementRecord = {
      id, requestId: input.requestId, ledgerId: entry.id, shop: input.shop, walletId: wallet.id, wallet: wallet.name,
      amount: amount.toString(), paidAt: paidAt.toISOString(), lines,
    };
    const numbers = new Set(input.jobs);
    const workspace = {
      ...row.data, revision: row.data.revision + 1,
      jobs: row.data.jobs.map((job) => numbers.has(job.no) ? { ...job, receipt: id } : job),
      receipts: [receipt, ...row.data.receipts],
    };
    await tx.systemSetting.update({ where: { id: row.id }, data: { value: JSON.stringify(workspace) } });
    await audit(tx, {
      businessId: user.businessId, userId: user.id, branchId, action: "SETTLE", module: "repair",
      resourceType: "PartnerSettlement", resourceId: entry.id,
      after: { branchId, receipt: id, shop: input.shop, walletId: wallet.id, amount: amount.toString(), jobs: input.jobs },
    });
    return { workspace, receipt };
  });
}
