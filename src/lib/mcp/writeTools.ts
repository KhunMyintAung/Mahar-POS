import { createHash, createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { toMinor, minorToDecimalString, MoneyError } from "@/lib/money";
import { rowsToCsv } from "@/lib/csv";
import { parseProductCsv } from "@/lib/productCsv";
import { parseContactCsv } from "@/lib/contactCsv";
import { generateSku } from "@/lib/sku";
import { todayBusinessDate, isValidBusinessDate, shopZone, zoneOffsetMinutes } from "@/lib/dates";
import { purchaseDateNote } from "@/lib/purchaseDate";
import { REPAIR_STATUSES, PRIORITIES, type RepairStatus } from "@/lib/repairStatus";
import { assertBarcodeFree } from "@/services/itemAliasService";
import { moveStock } from "@/services/stockService";
import { createSale, createPurchase, cancelSaleOrPurchase } from "@/services/posService";
import { computeTax, loadTaxSettings } from "@/lib/tax";
import { collectReceivable, createPayable, createReceivable, payPayable } from "@/services/creditService";
import { CURRENCIES } from "@/lib/currency";
import {
  decodeItemImageBase64, fetchItemImageUrl, ItemImageError,
  MCP_MAX_IMAGE_BYTES, MCP_MAX_IMAGES_PER_ITEM,
} from "./itemImage";
import { normalizeExternalImageUrl } from "@/lib/itemImageUrl";
import { createTransfer, postLedger } from "@/services/walletService";
import { recordBillerTxn } from "@/services/billerService";
import { createIncomeExpenseEntry, recordPurchaseExpense } from "@/services/incomeExpenseService";
import { createRepairJob, updateRepairStatus, updateRepairDetails, payRepairBalance, repairRecordOnly } from "@/services/repairService";
import { cleanImeis, receiveSerials, removeSerials } from "@/services/serialService";
import { readPartnerWorkspace, savePartnerWorkspace } from "@/services/partnerWorkspaceService";
import { buildReport } from "@/services/reportService";
import { businessCurrency } from "@/services/currencyService";
import {
  McpToolError, resolveBranchId, MAX_EXPORT_ROWS,
  type McpContext, type McpScope, type McpToolDef,
} from "./types";

/**
 * MCP write / sale / import / export tools.
 *
 * Conventions:
 * - Money in arguments and results is in currency units (e.g. 1500 = MMK 1,500);
 *   the database stores BigInt minor units (scale 100) via toMinor().
 * - Every query is scoped to ctx.businessId; branch access goes through
 *   resolveBranchId() plus a check that the branch belongs to the business.
 * - Domain invariants (stock, wallet ledger, sale/purchase, credit, biller
 *   float, repair money) are delegated to the existing services, never
 *   re-implemented with raw prisma writes.
 * - Every write is audited as action "mcp.<tool>", module "mcp", inside the
 *   same transaction as the write where the service takes a tx, so a write
 *   can never commit unaudited. Tools whose service owns its transaction
 *   (partner workspace) and exports audit afterwards, best-effort, so an
 *   audit failure never hides a result that already happened.
 * - Idempotency: create_sale has its own required clientRef (unique on Sale).
 *   Every other write tool accepts an optional clientRef (CSV imports only
 *   on a real import, dry_run:false; a dry run writes nothing to dedupe).
 *   It is recorded in the existing ClientOp table
 *   (kind "mcp.<tool>", key namespaced by tool+business) inside the same
 *   transaction as the write and its audit row, and the result summary is
 *   stored in that audit row's `after`. A repeat with the same clientRef
 *   returns the original result with idempotent:true and writes nothing.
 *   Race safety: two concurrent calls with the same clientRef both run, but
 *   only one can insert the ClientOp row; the loser's whole transaction
 *   (money, stock, audit) rolls back on that unique key and it then returns
 *   the winner's result. The audit row also stores a hash of the payload
 *   (alias spellings normalised, confirm/preview fields excluded): the same
 *   clientRef with a different payload is an IDEMPOTENCY_CONFLICT error, not
 *   a silent replay. Limits: without clientRef there is no dedupe, a legacy
 *   clientRef recorded before payload hashes existed replays unchecked, and
 *   a clientRef whose audit summary was redacted/lost replays as a bare
 *   idempotent marker. partner_job_update and the CSV imports run outside a
 *   single transaction (service-owned / per-row), so their ClientOp claim is
 *   recorded after the write; a crash in between can re-run on retry.
 * - Destructive tools (adjust_stock, wallet_transfer, wallet_adjust,
 *   cancel_sale) require confirm:true or a confirmToken for EVERY token,
 *   admin included (enforced in define() below, not just by the server).
 *   preview:true writes nothing and returns a confirmToken (HMAC, bound to
 *   tool + business + argument hash, 5 minutes) to execute with. A reason is
 *   required for adjust_stock, wallet_adjust and cancel_sale. CSV imports
 *   default to dry_run:true; a real import needs dry_run:false explicitly.
 * - Services require a real user id as author (their own audit rows have a
 *   foreign key to User). The token's createdById is used when set; when the
 *   token has no linked user, the business Owner is the author and the audit
 *   row records the token id/name (and actorFallback) for attribution.
 */

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

type Db = Tx | typeof prisma;

/** Minor units -> currency units as a JSON number. */
const out = (minor: bigint | null | undefined): number => Number(minor ?? 0n) / 100;

/** Currency units (tool argument) -> minor units. */
function minor(amount: number): bigint {
  try {
    return toMinor(amount);
  } catch {
    throw new McpToolError(`Invalid amount: ${amount}`);
  }
}

const actorCache = new WeakMap<McpContext, Promise<string>>();

/** The user id writes are authored by: the token's creator, else the Owner. */
function actorId(ctx: McpContext): Promise<string> {
  let cached = actorCache.get(ctx);
  if (!cached) {
    cached = (async () => {
      if (ctx.createdById) {
        const user = await prisma.user.findFirst({
          where: { id: ctx.createdById, businessId: ctx.businessId, deletedAt: null },
          select: { id: true },
        });
        if (!user) throw new McpToolError("This token's linked user does not belong to the business");
        return user.id;
      }
      const owner = await prisma.user.findFirst({
        where: { businessId: ctx.businessId, active: true, deletedAt: null, role: { name: "Owner" } },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (!owner) throw new McpToolError("No active Owner user to author MCP writes; link the token to a user");
      return owner.id;
    })();
    actorCache.set(ctx, cached);
  }
  return cached;
}

async function auditMcp(
  db: Db, ctx: McpContext, tool: string,
  opts: { branchId?: string | null; resourceType: string; resourceId?: string; after?: Record<string, unknown>; reason?: string },
) {
  await audit(db, {
    businessId: ctx.businessId,
    userId: await actorId(ctx),
    branchId: opts.branchId ?? undefined,
    action: `mcp.${tool}`,
    module: "mcp",
    resourceType: opts.resourceType,
    resourceId: opts.resourceId,
    reason: opts.reason,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    after: {
      tokenId: ctx.tokenId, tokenName: ctx.tokenName, tool,
      ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
      ...(ctx.createdById ? {} : { actorFallback: "business Owner (token has no linked user)" }),
      ...opts.after,
    },
  });
}

/** Audit after the fact (service-owned tx / export): never hide the result. */
async function auditBestEffort(
  ctx: McpContext, tool: string,
  opts: Parameters<typeof auditMcp>[3],
): Promise<string | undefined> {
  try {
    await auditMcp(prisma, ctx, tool, opts);
    return undefined;
  } catch (e) {
    return `Audit log write failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

// ---------------------------------------------------------------------------
// Idempotency via ClientOp (see header). The audit row of the first call
// carries { clientRef, result } in `after`, which is what a replay returns.
// ---------------------------------------------------------------------------

/** Alias spellings that mean the same argument (canonical name first). Both
 *  present with different values is an error (see define()); for payload
 *  hashing they collapse to the canonical name, so price:5 and
 *  sellingPrice:5 are the same payload. */
const ALIAS_PAIRS: [string, string][] = [
  ["sellingPrice", "price"], ["costPrice", "cost"],
  ["problem", "issue"], ["estimatedCost", "estimate"],
  ["technician_id", "technicianId"], ["technician_name", "technicianName"],
  ["promised_date", "promisedDate"],
  ["fromWalletId", "from"], ["toWalletId", "to"],
  ["note", "notes"], ["saleId", "id"],
  ["include_inactive", "includeInactive"],
  ["date", "creditDate"], ["date", "payableDate"],
];

function aliasConflict(args: Record<string, unknown>): string | null {
  for (const [canonical, alias] of ALIAS_PAIRS) {
    const a = args[canonical], b = args[alias];
    if (a !== undefined && b !== undefined && stableStringify(a) !== stableStringify(b)) {
      return `Conflicting arguments: ${canonical} and ${alias} are aliases but have different values; pass only one`;
    }
  }
  return null;
}

/** Deterministic JSON (sorted keys, undefined dropped) for hashing/compare. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/** The payload a clientRef / confirmToken is bound to: the arguments with
 *  alias spellings normalised and the confirmation machinery itself
 *  (clientRef, confirm, confirmToken, preview) removed, so preview ->
 *  confirm and confirm:true -> confirmToken retries hash the same. */
function canonicalArgs(args: Record<string, unknown>): Record<string, unknown> {
  const outArgs: Record<string, unknown> = { ...args };
  for (const [canonical, alias] of ALIAS_PAIRS) {
    if (outArgs[canonical] === undefined && outArgs[alias] !== undefined) {
      outArgs[canonical] = outArgs[alias];
    }
    delete outArgs[alias];
  }
  delete outArgs.clientRef;
  delete outArgs.confirm;
  delete outArgs.confirmToken;
  delete outArgs.preview;
  return outArgs;
}

const payloadHash = (args: Record<string, unknown>): string =>
  createHash("sha256").update(stableStringify(canonicalArgs(args))).digest("hex");

const idemKey = (ctx: McpContext, tool: string, clientRef: string) =>
  `mcp:${tool}:${ctx.businessId}:${clientRef}`;

/** The stored result of an earlier call with this clientRef, or null. */
async function idemReplay(
  db: Db, ctx: McpContext, tool: string, clientRef?: string,
  args?: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (!clientRef) return null;
  const row = await db.clientOp.findUnique({ where: { clientRef: idemKey(ctx, tool, clientRef) } });
  if (!row) return null;
  if (row.businessId !== ctx.businessId || row.kind !== `mcp.${tool}`) {
    throw new McpToolError("This clientRef was already used for a different operation; use a fresh clientRef");
  }
  const auditRow = await db.auditLog.findFirst({
    where: {
      businessId: ctx.businessId, action: `mcp.${tool}`,
      after: { contains: `"clientRef":${JSON.stringify(clientRef)}` },
    },
    orderBy: { createdAt: "desc" }, select: { after: true },
  }) ?? (row.refId ? await db.auditLog.findFirst({
    where: { businessId: ctx.businessId, action: `mcp.${tool}`, resourceId: row.refId },
    orderBy: { createdAt: "desc" }, select: { after: true },
  }) : null);
  let result: Record<string, unknown> | undefined;
  try {
    const after = auditRow?.after ? JSON.parse(auditRow.after) as Record<string, unknown> : undefined;
    // Same key, different payload: never silently replay the first result.
    // (Rows recorded before payload hashes existed have none and replay
    // unchecked, as they always did.)
    if (args && typeof after?.payloadHash === "string" && after.payloadHash !== payloadHash(args)) {
      throw new McpToolError(
        `IDEMPOTENCY_CONFLICT: clientRef ${clientRef} was already used for ${tool} with different arguments; use a fresh clientRef for a different operation`);
    }
    if (after && typeof after.result === "object" && after.result !== null) {
      result = after.result as Record<string, unknown>;
    }
  } catch (e) {
    if (e instanceof McpToolError) throw e;
    /* summary unreadable: replay as a bare marker below */
  }
  return result
    ? { ...result, idempotent: true, clientRef }
    : {
        idempotent: true, clientRef, resourceId: row.refId,
        note: "This clientRef was already recorded; the original result summary is unavailable, so nothing was written again",
      };
}

/** Claim the clientRef inside the write transaction (unique key = race guard). */
async function idemRecord(tx: Tx, ctx: McpContext, tool: string, clientRef: string | undefined, refId: string) {
  if (!clientRef) return;
  await tx.clientOp.create({
    data: { clientRef: idemKey(ctx, tool, clientRef), businessId: ctx.businessId, kind: `mcp.${tool}`, refId },
  });
}

/** Audit `after` fragment storing the replayable result summary. */
const idemAfter = (
  clientRef: string | undefined, result: Record<string, unknown>,
  args?: Record<string, unknown>,
) => clientRef ? { clientRef, result, ...(args ? { payloadHash: payloadHash(args) } : {}) } : {};

/** First-call return shape: flag that this call (not a replay) did the write. */
const idemReturn = (clientRef: string | undefined, result: Record<string, unknown>) =>
  clientRef ? { ...result, idempotent: false, clientRef } : result;

/**
 * Run a write in one transaction with clientRef dedupe: replay short-circuits
 * before any write; a concurrent duplicate loses on the ClientOp unique key,
 * its transaction rolls back, and it returns the winner's stored result.
 */
async function idempotentTx(
  ctx: McpContext, tool: string, clientRef: string | undefined,
  args: Record<string, unknown>,
  run: (tx: Tx) => Promise<unknown>,
): Promise<unknown> {
  try {
    return await prisma.$transaction(async (tx) => {
      const replay = await idemReplay(tx, ctx, tool, clientRef, args);
      if (replay) return replay;
      return run(tx);
    });
  } catch (e) {
    if (clientRef && e && typeof e === "object" && (e as { code?: string }).code === "P2002") {
      // Lost the race: replay the winner, or IDEMPOTENCY_CONFLICT if the
      // winner's payload was not this call's payload.
      const replay = await idemReplay(prisma, ctx, tool, clientRef, args);
      if (replay) return replay;
    }
    throw e;
  }
}

/**
 * Idempotency for tools that cannot claim the ClientOp inside the write
 * transaction (partner workspace, per-row CSV imports): check for a replay
 * before writing, then claim + audit the result afterwards. A concurrent
 * duplicate that loses the claim returns the winner's result.
 */
async function idemClaimAfter(
  ctx: McpContext, tool: string, clientRef: string | undefined,
  args: Record<string, unknown>, refId: string,
  result: Record<string, unknown>,
  auditOpts: { branchId?: string | null; resourceType: string },
  storedResult?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!clientRef) return result;
  try {
    await prisma.$transaction(async (tx) => {
      await idemRecord(tx, ctx, tool, clientRef, refId);
      await auditMcp(tx, ctx, tool, {
        ...auditOpts, resourceId: refId,
        after: { ...idemAfter(clientRef, storedResult ?? result, args) },
      });
    });
  } catch (e) {
    if (e && typeof e === "object" && (e as { code?: string }).code === "P2002") {
      const replay = await idemReplay(prisma, ctx, tool, clientRef, args);
      if (replay) return replay;
    }
    throw e;
  }
  return idemReturn(clientRef, result);
}

/** Throw if a branch (of a wallet/job/record) is outside the token's scope. */
function assertBranchInScope(ctx: McpContext, branchId: string | null | undefined, what = "Record") {
  if (branchId && ctx.branchIds.length && !ctx.branchIds.includes(branchId)) {
    throw new McpToolError(`${what} is in a branch outside this token's allowed branches`);
  }
}

/**
 * The branch to act on: the requested one (scope-checked), the token's only
 * branch, or the business's only active branch. Ambiguity is an error that
 * names the choices instead of guessing.
 */
async function requireBranchId(ctx: McpContext, requested?: string | null, db: Db = prisma): Promise<string> {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) {
    const branch = await db.branch.findFirst({
      where: { id: resolved, businessId: ctx.businessId, active: true },
      select: { id: true },
    });
    if (!branch) throw new McpToolError("Branch not found in this business (or inactive)");
    return branch.id;
  }
  const branches = await db.branch.findMany({
    where: {
      businessId: ctx.businessId, active: true,
      ...(ctx.branchIds.length ? { id: { in: ctx.branchIds } } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true },
    take: 21,
  });
  if (branches.length === 1) return branches[0].id;
  if (branches.length === 0) throw new McpToolError("This business has no active branch in this token's scope");
  throw new McpToolError(
    `branchId is required; this token can use: ${branches.map((b) => `${b.name} (${b.id})`).join(", ")}`,
  );
}

/** Branch filter for list/export queries: requested, else token scope. */
async function branchFilter(ctx: McpContext, requested?: string | null): Promise<{ branchId?: string | { in: string[] } }> {
  const resolved = resolveBranchId(ctx, requested);
  if (resolved) {
    const branch = await prisma.branch.findFirst({
      where: { id: resolved, businessId: ctx.businessId },
      select: { id: true },
    });
    if (!branch) throw new McpToolError("Branch not found in this business");
    return { branchId: resolved };
  }
  return ctx.branchIds.length ? { branchId: { in: ctx.branchIds } } : {};
}

/**
 * The wallet to move money through: the named one (verified against the
 * business, branch scope, and optionally an exact branch), or the only
 * active wallet in the branch. Ambiguity is an error, never a guess.
 */
async function pickWallet(
  ctx: McpContext, db: Db,
  opts: { walletId?: string | null; branchId?: string; exactBranch?: boolean },
): Promise<{ id: string; name: string; branchId: string | null; currency: string }> {
  if (opts.walletId) {
    const wallet = await db.wallet.findFirst({
      where: { id: opts.walletId, businessId: ctx.businessId, deletedAt: null },
      select: { id: true, name: true, branchId: true, currency: true, active: true },
    });
    if (!wallet) throw new McpToolError("Wallet not found in this business");
    if (!wallet.active) throw new McpToolError(`Wallet ${wallet.name} is inactive`);
    assertBranchInScope(ctx, wallet.branchId, "Wallet");
    if (opts.branchId && wallet.branchId && wallet.branchId !== opts.branchId) {
      throw new McpToolError(`Wallet ${wallet.name} belongs to a different branch`);
    }
    if (opts.exactBranch && opts.branchId && wallet.branchId !== opts.branchId) {
      throw new McpToolError(`Wallet ${wallet.name} is not a wallet of this branch`);
    }
    return wallet;
  }
  const wallets = await db.wallet.findMany({
    where: {
      businessId: ctx.businessId, deletedAt: null, active: true,
      ...(opts.branchId ? { branchId: opts.branchId } : {}),
      ...(ctx.branchIds.length ? { OR: [{ branchId: { in: ctx.branchIds } }, { branchId: null }] } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, branchId: true, currency: true },
    take: 21,
  });
  if (wallets.length === 1) return wallets[0];
  if (wallets.length === 0) throw new McpToolError("No active wallet found; pass walletId");
  throw new McpToolError(
    `walletId is required; available wallets: ${wallets.map((w) => `${w.name} (${w.id})`).join(", ")}`,
  );
}

async function requireContact(db: Db, businessId: string, id: string, what = "Contact") {
  const contact = await db.contact.findFirst({ where: { id, businessId, deletedAt: null } });
  if (!contact) throw new McpToolError(`${what} not found in this business`);
  return contact;
}

async function requireItem(db: Db, businessId: string, id: string) {
  const item = await db.item.findFirst({ where: { id, businessId, deletedAt: null } });
  if (!item) throw new McpToolError("Item not found in this business");
  return item;
}

/** Find an item category by name (case-insensitive), creating it if absent. */
async function categoryIdForName(
  tx: Tx, businessId: string, name: string, parentId: string | null = null,
): Promise<string> {
  const clean = name.trim().slice(0, 120);
  const found = await tx.itemCategory.findFirst({
    where: { businessId, parentId, name: { equals: clean, mode: "insensitive" } },
    select: { id: true, active: true },
  });
  if (found) {
    if (!found.active) await tx.itemCategory.update({ where: { id: found.id }, data: { active: true } });
    return found.id;
  }
  const made = await tx.itemCategory.create({ data: { businessId, name: clean, parentId }, select: { id: true } });
  return made.id;
}

export type BareCategoryCandidate = {
  id: string; parentId: string | null; itemCount: number;
};

/** A bare category name ("LCD") can match both a top-level category and a
 *  sub-category ("Spare Parts › LCD"). Pick the one actually in use: the
 *  unique candidate with the most items. All empty: the top-level one (the
 *  old behaviour). A tie between in-use candidates is ambiguous — the
 *  caller must pass the full path. */
export function chooseBareCategory(
  candidates: BareCategoryCandidate[],
): { kind: "none" } | { kind: "one"; id: string } | { kind: "ambiguous" } {
  if (!candidates.length) return { kind: "none" };
  if (candidates.length === 1) return { kind: "one", id: candidates[0].id };
  const max = Math.max(...candidates.map((c) => c.itemCount));
  if (max > 0) {
    const winners = candidates.filter((c) => c.itemCount === max);
    return winners.length === 1 ? { kind: "one", id: winners[0].id } : { kind: "ambiguous" };
  }
  const top = candidates.filter((c) => c.parentId === null);
  return top.length === 1 ? { kind: "one", id: top[0].id } : { kind: "ambiguous" };
}

/** Resolve category / categoryId arguments to a category id (or undefined). */
async function resolveCategory(
  tx: Tx, businessId: string, category?: string, categoryId?: string,
): Promise<string | undefined> {
  if (categoryId) {
    const found = await tx.itemCategory.findFirst({ where: { id: categoryId, businessId }, select: { id: true } });
    if (!found) throw new McpToolError("Category not found in this business");
    return found.id;
  }
  if (category?.trim()) {
    const parts = category.split("›").map((s) => s.trim()).filter(Boolean);
    if (parts.length === 1) {
      // Bare name: it may exist at more than one level (top-level "LCD"
      // with no items beside "Spare Parts › LCD" holding them all). Never
      // silently file into the empty top-level one.
      const found = await tx.itemCategory.findMany({
        where: { businessId, name: { equals: parts[0], mode: "insensitive" } },
        select: {
          id: true, name: true, parentId: true, active: true,
          _count: { select: { items: { where: { deletedAt: null } } } },
        },
      });
      const choice = chooseBareCategory(
        found.map((c) => ({ id: c.id, parentId: c.parentId, itemCount: c._count.items })));
      if (choice.kind === "ambiguous") {
        const parentIds = [...new Set(found.map((c) => c.parentId).filter((v): v is string => Boolean(v)))];
        const parents = parentIds.length
          ? await tx.itemCategory.findMany({
              where: { businessId, id: { in: parentIds } }, select: { id: true, name: true },
            })
          : [];
        const parentName = new Map(parents.map((c) => [c.id, c.name]));
        const paths = found.map((c) =>
          `"${c.parentId ? `${parentName.get(c.parentId) ?? "?"} › ` : ""}${c.name}" (${c._count.items} items)`);
        throw new McpToolError(
          `Category "${parts[0]}" matches more than one category: ${paths.join(", ")}. ` +
          `Pass the full path, e.g. category: "Parent › ${parts[0]}", or categoryId.`);
      }
      if (choice.kind === "one") {
        const picked = found.find((c) => c.id === choice.id)!;
        if (!picked.active) {
          await tx.itemCategory.update({ where: { id: picked.id }, data: { active: true } });
        }
        return picked.id;
      }
      // No match at all: fall through and create it top-level, as before.
    }
    // "Phone › Second" walks/creates the path one level at a time.
    let parentId: string | null = null;
    let id: string | undefined;
    for (const part of parts) {
      id = await categoryIdForName(tx, businessId, part, parentId);
      parentId = id;
    }
    return id;
  }
  return undefined;
}

/** Resolve a unit name (free text per shop, e.g. pcs/box/kg/ခု) or unitId to a Unit row,
 *  creating/reactivating by name like the app CSV import. Null clears (update only). */
async function resolveUnit(
  tx: Tx, businessId: string, unit?: string | null, unitId?: string | null,
): Promise<{ id: string; name: string } | null | undefined> {
  if (unitId !== undefined) {
    if (unitId === null) return null;
    const found = await tx.unit.findFirst({ where: { id: unitId, businessId }, select: { id: true, name: true, active: true } });
    if (!found) throw new McpToolError("Unit not found in this business");
    if (unit?.trim() && unit.trim().toLowerCase() !== found.name.toLowerCase()) {
      throw new McpToolError("unit and unitId name different units; pass only one");
    }
    if (!found.active) await tx.unit.update({ where: { id: found.id }, data: { active: true } });
    return { id: found.id, name: found.name };
  }
  if (unit === undefined) return undefined;
  if (unit === null || !unit.trim()) return null;
  const name = unit.trim().slice(0, 60);
  const found = await tx.unit.findFirst({
    where: { businessId, name: { equals: name, mode: "insensitive" } },
    select: { id: true, name: true, active: true },
  });
  if (found) {
    if (!found.active) await tx.unit.update({ where: { id: found.id }, data: { active: true } });
    return { id: found.id, name: found.name };
  }
  return tx.unit.create({ data: { businessId, name }, select: { id: true, name: true } });
}

// ---------------------------------------------------------------------------
// Argument schemas (zod) + advertised JSON Schema
// ---------------------------------------------------------------------------

const idArg = z.string().trim().min(1).max(200);
const text = (max = 500) => z.string().trim().max(max);
const money = z.number().finite().min(0).max(1e12);
const posMoney = z.number().finite().positive().max(1e12);
const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidBusinessDate, "Invalid date (YYYY-MM-DD)");
const confirmArg = z.boolean().optional();
const previewArg = z.boolean().optional();
const confirmTokenArg = text(500).min(1).optional();
const clientRefArg = text(200).min(1).optional();

const jStr = (description?: string) => ({ type: "string", ...(description ? { description } : {}) });
const jMoney = (description?: string) => ({ type: "number", minimum: 0, ...(description ? { description } : {}) });
const jPosMoney = (description?: string) => ({ type: "number", exclusiveMinimum: 0, ...(description ? { description } : {}) });
const jInt = (description?: string) => ({ type: "integer", ...(description ? { description } : {}) });
const jBool = (description?: string) => ({ type: "boolean", ...(description ? { description } : {}) });
const jDate = (description?: string) => ({ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", ...(description ? { description } : {}) });
const jObj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false,
});
const jConfirm = jBool("True to execute (admin included), unless confirmToken from preview is passed");
const jPreview = jBool("Destructive tools only: true = write nothing, return a preview plus a confirmToken (valid 5 minutes) to execute with");
const jConfirmToken = jStr("Token from a preview:true call; executes only with the exact same arguments, within 5 minutes");
const jClientRef = jStr("Idempotency key: same clientRef+args returns original result; different args = IDEMPOTENCY_CONFLICT. Fresh key per operation");

// ---------------------------------------------------------------------------
// Destructive confirmation: confirm:true, or preview -> confirmToken.
// No scope (admin included) bypasses this; it is enforced in define() for
// every destructive tool, on top of whatever gate the server applies.
// ---------------------------------------------------------------------------

const CONFIRM_TOKEN_TTL_MS = 5 * 60_000;
/** Destructive tools that must say why (schema-required and runtime-checked). */
const REASON_REQUIRED = new Set(["adjust_stock", "wallet_adjust", "cancel_sale"]);

function confirmSecret(ctx: McpContext): string {
  // AUTH_SECRET when set. The fallback is only as strong as the token id,
  // but confirm:true alone also executes, so the token is a guard against
  // executing something other than what was previewed, not an auth boundary
  // against the token holder.
  return process.env.AUTH_SECRET
    || createHash("sha256").update(`mcp-confirm-fallback:${ctx.businessId}:${ctx.tokenId}`).digest("hex");
}

function confirmSignature(
  ctx: McpContext, tool: string, args: Record<string, unknown>, expiresAtMs: number,
): string {
  return createHmac("sha256", confirmSecret(ctx))
    .update(`mcp-confirm:v1:${tool}:${ctx.businessId}:${payloadHash(args)}:${expiresAtMs}`)
    .digest("base64url");
}

function issueConfirmToken(ctx: McpContext, tool: string, args: Record<string, unknown>) {
  const expiresAtMs = Date.now() + CONFIRM_TOKEN_TTL_MS;
  return {
    confirmToken: `v1.${expiresAtMs}.${confirmSignature(ctx, tool, args, expiresAtMs)}`,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

function verifyConfirmToken(
  ctx: McpContext, tool: string, args: Record<string, unknown>, token: string,
): void {
  const fail = (why: string) => {
    throw new McpToolError(
      `Invalid confirmToken for ${tool} (${why}); call with preview:true again and confirm with the fresh token, or pass confirm:true`);
  };
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") fail("malformed");
  const expiresAtMs = Number(parts[1]);
  if (!Number.isFinite(expiresAtMs)) fail("malformed");
  if (expiresAtMs <= Date.now()) fail("expired");
  if (expiresAtMs > Date.now() + CONFIRM_TOKEN_TTL_MS + 60_000) fail("expiry too far ahead");
  const expected = Buffer.from(confirmSignature(ctx, tool, args, expiresAtMs));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    fail("does not match this tool, business and arguments");
  }
}

/**
 * Gate a destructive call. Returns the preview result when preview:true
 * (nothing executes), otherwise returns null to proceed: confirm:true, or a
 * confirmToken bound to this exact tool + business + arguments.
 */
function destructiveGate(
  ctx: McpContext, tool: string, args: Record<string, unknown>,
): Record<string, unknown> | null {
  if (REASON_REQUIRED.has(tool) && !(typeof args.reason === "string" && args.reason.trim())) {
    throw new McpToolError(`${tool} requires a non-empty reason`);
  }
  if (args.preview === true) {
    if (args.confirmToken !== undefined) {
      throw new McpToolError("Pass either preview:true (to get a confirmToken) or confirmToken (to execute), not both");
    }
    const { confirmToken, expiresAt } = issueConfirmToken(ctx, tool, args);
    const shown: Record<string, unknown> = { ...args };
    delete shown.preview;
    delete shown.confirm;
    delete shown.confirmToken;
    return {
      preview: {
        tool, destructive: true, arguments: shown,
        summary: `${tool} would execute with the arguments shown; nothing has been written yet`,
      },
      confirmToken, expiresAt,
      note: "Call again within 5 minutes with the exact same arguments plus this confirmToken to execute (or pass confirm:true instead)",
    };
  }
  if (args.confirmToken !== undefined) {
    verifyConfirmToken(ctx, tool, args, String(args.confirmToken));
    return null;
  }
  if (args.confirm === true) return null;
  throw new McpToolError(
    `${tool} is destructive and needs confirmation for every token (admin included): ` +
    `explain to the user what will change, then call again with "confirm": true, ` +
    `or call with "preview": true first and execute with the returned confirmToken`);
}

function define<S extends z.ZodType>(def: {
  name: string; title: string; description: string; scope: McpScope;
  destructive?: boolean; inputSchema: Record<string, unknown>; schema: S;
  run: (ctx: McpContext, args: z.infer<S>) => Promise<unknown>;
}): McpToolDef {
  return {
    ...def,
    // Alias pairs present with different values fail validation, before run.
    schema: def.schema.superRefine((value: unknown, refineCtx) => {
      if (value && typeof value === "object") {
        const conflict = aliasConflict(value as Record<string, unknown>);
        if (conflict) refineCtx.addIssue({ code: "custom", message: conflict });
      }
    }),
    run: async (ctx: McpContext, args: never) => {
      try {
        const raw = (args ?? {}) as Record<string, unknown>;
        // Also checked here so a direct run() cannot skip the schema.
        const conflict = aliasConflict(raw);
        if (conflict) throw new McpToolError(conflict);
        if (def.destructive) {
          const preview = destructiveGate(ctx, def.name, raw);
          if (preview) return preview;
        }
        return await def.run(ctx, args as z.infer<S>);
      } catch (e) {
        if (e instanceof McpToolError) throw e;
        if (e instanceof ApiError || e instanceof MoneyError || e instanceof ItemImageError) throw new McpToolError(e.message);
        throw e;
      }
    },
  } as McpToolDef;
}

// ---------------------------------------------------------------------------
// Serializers (money out in currency units)
// ---------------------------------------------------------------------------

function itemOut(item: {
  id: string; name: string; sku: string; barcode: string | null; categoryId: string | null;
  costPrice: bigint; sellingPrice: bigint; active: boolean; trackStock: boolean; trackSerial: boolean;
  minStock: number; description: string | null; unitId?: string | null; onlineVisible?: boolean;
}, categoryName?: string | null, unitName?: string | null) {
  return {
    id: item.id, name: item.name, sku: item.sku, barcode: item.barcode,
    categoryId: item.categoryId, category: categoryName ?? undefined,
    unitId: item.unitId ?? null, unit: unitName ?? null,
    costPrice: out(item.costPrice), sellingPrice: out(item.sellingPrice),
    active: item.active, trackStock: item.trackStock, trackSerial: item.trackSerial,
    minStock: item.minStock, description: item.description,
    onlineVisible: item.onlineVisible ?? false,
  };
}

function contactOut(c: {
  id: string; name: string; phone: string | null; telegram: string | null; address: string | null;
  type: string; supplierType?: string | null; branchId: string | null; creditLimit: bigint; notes: string | null; active: boolean;
}) {
  return {
    id: c.id, name: c.name, phone: c.phone, telegram: c.telegram, address: c.address,
    type: c.type, supplier_type: c.supplierType ?? null, branchId: c.branchId,
    creditLimit: out(c.creditLimit), notes: c.notes, active: c.active,
  };
}

function saleOut(s: {
  id: string; txnNo: string; branchId: string; customerId: string | null; subtotal: bigint;
  discount: bigint; total: bigint; paidAmount: bigint; paymentStatus: string; status: string;
  walletId: string | null; receivableId: string | null; date: string; clientRef: string | null;
  totalCost: bigint; profit: bigint;
  taxAmount: bigint; taxRate: number; taxName: string | null; taxMode: string | null;
}) {
  return {
    id: s.id, txnNo: s.txnNo, branchId: s.branchId, customerId: s.customerId,
    subtotal: out(s.subtotal), discount: out(s.discount),
    taxAmount: out(s.taxAmount), taxRate: s.taxRate, taxName: s.taxName, taxMode: s.taxMode,
    total: out(s.total),
    paidAmount: out(s.paidAmount), unpaidAmount: out(s.total - s.paidAmount),
    paymentStatus: s.paymentStatus, status: s.status, walletId: s.walletId,
    receivableId: s.receivableId, date: s.date, clientRef: s.clientRef,
    totalCost: out(s.totalCost), profit: out(s.profit),
  };
}

// ---------------------------------------------------------------------------
// Write tools: items, stock, contacts
// ---------------------------------------------------------------------------

const createItem = define({
  name: "create_item",
  title: "Create item",
  description: "Create a stock item. Prices in currency units. Category/unit by name (created if new) or id. SKU generated if omitted. openingStock needs branchId only when ambiguous. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    name: jStr("Item name"), category: jStr("Category name, created if new"), categoryId: jStr(),
    unit: jStr("Unit name e.g. pcs, box, kg, ခု; created if new"), unitId: jStr("Existing unit id (alternative to unit)"),
    costPrice: jMoney("Cost per unit"), sellingPrice: jMoney("Selling price per unit"),
    barcode: jStr(), sku: jStr("Generated from the name when omitted"),
    openingStock: jInt("Units put on the shelf at creation"), branchId: jStr("Branch for openingStock"),
    description: jStr(), minStock: jInt(), trackStock: jBool("False = unlimited quantity, no stock counted"),
    onlineVisible: jBool("True = show in the Online Shop (default false)"),
    clientRef: jClientRef,
  }, ["name"]),
  schema: z.strictObject({
    name: text(200).min(1), category: text(200).optional(), categoryId: idArg.optional(),
    unit: text(60).min(1).optional(), unitId: idArg.optional(),
    costPrice: money.optional(), sellingPrice: money.optional(),
    barcode: text(64).optional(), sku: text(64).optional(),
    openingStock: z.number().int().min(0).max(1_000_000).optional(), branchId: idArg.optional(),
    description: text(1000).optional(), minStock: z.number().int().min(0).max(1_000_000).optional(),
    trackStock: z.boolean().optional(), onlineVisible: z.boolean().optional(), clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = args.openingStock || args.branchId
      ? await requireBranchId(ctx, args.branchId) : resolveBranchId(ctx, undefined);
    return idempotentTx(ctx, "create_item", args.clientRef, args, async (tx) => {
      const categoryId = await resolveCategory(tx, ctx.businessId, args.category, args.categoryId);
      const unit = await resolveUnit(tx, ctx.businessId, args.unit, args.unitId);
      const givenSku = args.sku?.trim();
      const sku = givenSku || await generateSku(args.name, async (candidate) =>
        Boolean(await tx.item.findUnique({
          where: { businessId_sku: { businessId: ctx.businessId, sku: candidate } }, select: { id: true },
        })));
      if (givenSku && await tx.item.findUnique({
        where: { businessId_sku: { businessId: ctx.businessId, sku } }, select: { id: true },
      })) throw new McpToolError(`SKU ${sku} already exists`);
      if (args.barcode?.trim()) await assertBarcodeFree(tx, { businessId: ctx.businessId, code: args.barcode });
      const item = await tx.item.create({
        data: {
          businessId: ctx.businessId, name: args.name.trim(), sku,
          barcode: args.barcode?.trim() || null, categoryId, unitId: unit?.id ?? null,
          costPrice: minor(args.costPrice ?? 0), sellingPrice: minor(args.sellingPrice ?? 0),
          description: args.description, minStock: args.minStock ?? 0,
          trackStock: args.trackStock ?? true, onlineVisible: args.onlineVisible ?? false,
        },
      });
      let stock: number | undefined;
      if (args.openingStock) {
        if (item.trackStock === false) throw new McpToolError("openingStock cannot be set on an unlimited-quantity item");
        const moved = await moveStock(tx, {
          businessId: ctx.businessId, itemId: item.id, branchId: branchId!,
          type: "ADJUSTMENT", quantity: args.openingStock,
          notes: "Opening stock (MCP create_item)", createdById: userId,
        });
        stock = moved.qtyAfter;
      }
      const category = categoryId
        ? await tx.itemCategory.findUnique({ where: { id: categoryId }, select: { name: true } }) : null;
      const result = { ...itemOut(item, category?.name, unit?.name), ...(stock !== undefined ? { stock, branchId } : {}) };
      await idemRecord(tx, ctx, "create_item", args.clientRef, item.id);
      await auditMcp(tx, ctx, "create_item", {
        branchId, resourceType: "Item", resourceId: item.id,
        after: { name: item.name, sku: item.sku, unit: unit?.name ?? null, costPrice: out(item.costPrice), sellingPrice: out(item.sellingPrice), openingStock: args.openingStock ?? 0, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const updateItem = define({
  name: "update_item",
  title: "Update item",
  description: "Update an item: name, prices, barcode/SKU, category, unit/unitId (null clears), active, description, minStock, trackStock, onlineVisible (show/hide in Online Shop). Only passed fields change. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    id: jStr("Item id"), name: jStr(), category: jStr("Category name, created if new"),
    categoryId: { type: ["string", "null"], description: "Null clears the category" },
    unit: { type: ["string", "null"], description: "Unit name e.g. pcs, box, kg, ခု; created if new. Null clears" },
    unitId: { type: ["string", "null"], description: "Existing unit id (alternative to unit). Null clears" },
    costPrice: jMoney(), cost: jMoney("Alias of costPrice"),
    sellingPrice: jMoney(), price: jMoney("Alias of sellingPrice"),
    barcode: { type: ["string", "null"], description: "Null clears the barcode" },
    sku: jStr(), active: jBool(), description: { type: ["string", "null"] },
    minStock: jInt(), trackStock: jBool(),
    onlineVisible: jBool("True = show in the Online Shop, false = hide"), clientRef: jClientRef,
  }, ["id"]),
  schema: z.strictObject({
    id: idArg, name: text(200).min(1).optional(), category: text(200).optional(),
    categoryId: idArg.nullable().optional(),
    unit: text(60).nullable().optional(), unitId: idArg.nullable().optional(),
    costPrice: money.optional(), cost: money.optional(),
    sellingPrice: money.optional(), price: money.optional(),
    barcode: text(64).nullable().optional(), sku: text(64).min(1).optional(),
    active: z.boolean().optional(), description: text(1000).nullable().optional(),
    minStock: z.number().int().min(0).max(1_000_000).optional(), trackStock: z.boolean().optional(),
    onlineVisible: z.boolean().optional(), clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    await actorId(ctx);
    return idempotentTx(ctx, "update_item", args.clientRef, args, async (tx) => {
      const before = await requireItem(tx, ctx.businessId, args.id);
      const data: Record<string, unknown> = {};
      if (args.name !== undefined) data.name = args.name.trim();
      const cost = args.costPrice ?? args.cost;
      if (cost !== undefined) data.costPrice = minor(cost);
      const price = args.sellingPrice ?? args.price;
      if (price !== undefined) data.sellingPrice = minor(price);
      if (args.barcode !== undefined) {
        if (args.barcode?.trim()) await assertBarcodeFree(tx, { businessId: ctx.businessId, code: args.barcode, itemId: before.id });
        data.barcode = args.barcode?.trim() || null;
      }
      if (args.sku !== undefined && args.sku.trim() !== before.sku) {
        const clash = await tx.item.findUnique({
          where: { businessId_sku: { businessId: ctx.businessId, sku: args.sku.trim() } }, select: { id: true },
        });
        if (clash) throw new McpToolError(`SKU ${args.sku.trim()} already exists`);
        data.sku = args.sku.trim();
      }
      if (args.categoryId !== undefined) {
        data.categoryId = args.categoryId === null ? null : await resolveCategory(tx, ctx.businessId, undefined, args.categoryId);
      } else if (args.category !== undefined) {
        data.categoryId = await resolveCategory(tx, ctx.businessId, args.category) ?? null;
      }
      let unitName: string | null | undefined;
      if (args.unit !== undefined || args.unitId !== undefined) {
        const unit = await resolveUnit(tx, ctx.businessId, args.unit, args.unitId);
        data.unitId = unit?.id ?? null;
        unitName = unit?.name ?? null;
      }
      if (args.active !== undefined) data.active = args.active;
      if (args.description !== undefined) data.description = args.description;
      if (args.minStock !== undefined) data.minStock = args.minStock;
      if (args.trackStock !== undefined) data.trackStock = args.trackStock;
      if (args.onlineVisible !== undefined) data.onlineVisible = args.onlineVisible;
      if (Object.keys(data).length === 0) throw new McpToolError("Nothing to update: pass at least one field besides id");
      const item = await tx.item.update({ where: { id: before.id }, data });
      const category = item.categoryId
        ? await tx.itemCategory.findUnique({ where: { id: item.categoryId }, select: { name: true } }) : null;
      const unit = unitName !== undefined ? unitName
        : item.unitId ? (await tx.unit.findUnique({ where: { id: item.unitId }, select: { name: true } }))?.name : null;
      const result = itemOut(item, category?.name, unit);
      await idemRecord(tx, ctx, "update_item", args.clientRef, item.id);
      await auditMcp(tx, ctx, "update_item", {
        resourceType: "Item", resourceId: item.id,
        after: {
          name: item.name, sku: item.sku,
          changes: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === "bigint" ? out(v) : v])),
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const uploadItemImage = define({
  name: "upload_item_image",
  title: "Upload item image",
  description: `Add a photo to an item for the Online Shop (max ${MCP_MAX_IMAGES_PER_ITEM} per item). Pass exactly one of: externalImageUrl (link only, no bytes stored — Google Drive share link, a link/IMAGE formula from a Google Sheet cell, or any public https image; Drive file must be shared anyone-with-the-link), dataUrl, imageBase64 (+ optional mimeType), or imageUrl (fetched and stored, JPEG/PNG/WebP at most ${MCP_MAX_IMAGE_BYTES / 1024} KB). onlineVisible:true also publishes the item in the same call. Pass clientRef to make a retry safe.`,
  scope: "write",
  inputSchema: jObj({
    itemId: jStr("Item id"),
    dataUrl: { type: "string", maxLength: Math.ceil(MCP_MAX_IMAGE_BYTES * 1.4) + 100, description: "data:image/jpeg|png|webp;base64,..." },
    imageBase64: { type: "string", maxLength: Math.ceil(MCP_MAX_IMAGE_BYTES * 1.4) + 100, description: "Raw base64 image bytes (no data: prefix)" },
    mimeType: { type: "string", enum: ["image/jpeg", "image/png", "image/webp"], description: "Declared type for imageBase64; must match the bytes" },
    imageUrl: { type: "string", maxLength: 2048, description: "Public http/https image URL to fetch and store (private/local addresses refused)" },
    externalImageUrl: { type: "string", maxLength: 2048, description: "Image link stored as-is, no bytes in the database: Google Drive share link, Google Sheet cell link/=IMAGE(...) formula, or public https image URL" },
    onlineVisible: jBool("Also set Online Shop visibility in the same call"),
    clientRef: jClientRef,
  }, ["itemId"]),
  schema: z.strictObject({
    itemId: idArg,
    dataUrl: z.string().min(1).max(Math.ceil(MCP_MAX_IMAGE_BYTES * 1.4) + 100).optional(),
    imageBase64: z.string().min(1).max(Math.ceil(MCP_MAX_IMAGE_BYTES * 1.4) + 100).optional(),
    mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]).optional(),
    imageUrl: z.string().trim().min(1).max(2048).optional(),
    externalImageUrl: z.string().trim().min(1).max(2048).optional(),
    onlineVisible: z.boolean().optional(), clientRef: clientRefArg,
  }).refine((a) => [a.dataUrl, a.imageBase64, a.imageUrl, a.externalImageUrl].filter(Boolean).length === 1,
    "Pass exactly one of dataUrl, imageBase64, imageUrl, externalImageUrl")
    .refine((a) => !a.mimeType || Boolean(a.imageBase64),
      "mimeType is only for imageBase64 (dataUrl and imageUrl carry their own type)"),
  run: async (ctx, args) => {
    await actorId(ctx);
    // A replay must not fetch the URL again (it may have changed or gone).
    const replay = await idemReplay(prisma, ctx, "upload_item_image", args.clientRef, args);
    if (replay) return replay;
    const source = args.externalImageUrl ? "external" : args.imageUrl ? "url" : args.dataUrl ? "dataUrl" : "base64";
    const externalUrl = args.externalImageUrl ? normalizeExternalImageUrl(args.externalImageUrl) : null;
    if (args.externalImageUrl && !externalUrl) {
      throw new McpToolError("externalImageUrl is not a usable image link. Paste a Google Drive share link (shared anyone-with-the-link), the image link or =IMAGE(...) formula from a Google Sheet cell, or a public https image URL — a spreadsheet link itself is not an image");
    }
    const decoded = externalUrl ? null : args.imageUrl
      ? await fetchItemImageUrl(args.imageUrl)
      : decodeItemImageBase64((args.dataUrl ?? args.imageBase64)!, args.mimeType);
    return idempotentTx(ctx, "upload_item_image", args.clientRef, args, async (tx) => {
      // Lock the item row while counting, as the app upload does, so two
      // uploads at once cannot both pass the limit or take the same sort.
      await tx.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${args.itemId} FOR UPDATE`;
      const item = await requireItem(tx, ctx.businessId, args.itemId);
      const existing = await tx.itemImage.findMany({
        where: { itemId: item.id }, select: { sort: true },
      });
      if (existing.length >= MCP_MAX_IMAGES_PER_ITEM) {
        throw new McpToolError(
          `${item.name} already has ${MCP_MAX_IMAGES_PER_ITEM} photos (the maximum); delete one with delete_item_image first`);
      }
      const sort = existing.reduce((max, i) => Math.max(max, i.sort), -1) + 1;
      const image = await tx.itemImage.create({
        data: externalUrl
          ? { businessId: ctx.businessId, itemId: item.id, url: externalUrl, sort }
          : { businessId: ctx.businessId, itemId: item.id, mime: decoded!.mime, data: decoded!.data, sort },
        select: { id: true },
      });
      const onlineVisible = args.onlineVisible ?? item.onlineVisible;
      if (args.onlineVisible !== undefined && args.onlineVisible !== item.onlineVisible) {
        await tx.item.update({ where: { id: item.id }, data: { onlineVisible: args.onlineVisible } });
      }
      const result = {
        itemId: item.id, item: item.name, sku: item.sku,
        imageId: image.id, imageUrl: externalUrl ?? `/api/public/item-image/${image.id}`,
        external: Boolean(externalUrl),
        mime: decoded?.mime ?? null, bytes: decoded?.data.length ?? 0, sort,
        imageCount: existing.length + 1, onlineVisible,
        ...(onlineVisible && !item.active
          ? { warning: "Item is inactive, so the Online Shop will not show it until it is active" } : {}),
      };
      await idemRecord(tx, ctx, "upload_item_image", args.clientRef, image.id);
      await auditMcp(tx, ctx, "upload_item_image", {
        resourceType: "ItemImage", resourceId: image.id,
        after: {
          item: item.name, sku: item.sku, source, mime: decoded?.mime ?? null,
          bytes: decoded?.data.length ?? 0, onlineVisible, ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const deleteItemImage = define({
  name: "delete_item_image",
  title: "Delete item image",
  description: "DESTRUCTIVE (confirm:true or preview confirmToken, admin included): delete one Online Shop photo from an item, by imageId (from list_items/get_item images[].id). Optional itemId guards against deleting a photo of a different item. Use it to remove a wrong photo or free a slot (max 4 per item) before uploading a replacement. Pass clientRef to make a retry safe.",
  scope: "write",
  destructive: true,
  inputSchema: jObj({
    imageId: jStr("Image id, from list_items/get_item images[].id"),
    itemId: jStr("Optional guard: the item the photo must belong to"),
    confirm: jConfirm, preview: jPreview, confirmToken: jConfirmToken, clientRef: jClientRef,
  }, ["imageId"]),
  schema: z.strictObject({
    imageId: idArg, itemId: idArg.optional(),
    confirm: confirmArg, preview: previewArg, confirmToken: confirmTokenArg, clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    await actorId(ctx);
    return idempotentTx(ctx, "delete_item_image", args.clientRef, args, async (tx) => {
      const image = await tx.itemImage.findFirst({
        where: { id: args.imageId, businessId: ctx.businessId },
        select: { id: true, itemId: true, url: true, mime: true, sort: true },
      });
      if (!image) throw new McpToolError("Image not found in this business");
      if (args.itemId && image.itemId !== args.itemId) {
        throw new McpToolError("That image belongs to a different item; nothing was deleted");
      }
      const item = await requireItem(tx, ctx.businessId, image.itemId);
      await tx.itemImage.delete({ where: { id: image.id } });
      const imageCount = await tx.itemImage.count({ where: { itemId: item.id } });
      const result = {
        deleted: true, imageId: image.id, itemId: item.id, item: item.name, sku: item.sku,
        external: Boolean(image.url), imageCount,
      };
      await idemRecord(tx, ctx, "delete_item_image", args.clientRef, image.id);
      await auditMcp(tx, ctx, "delete_item_image", {
        resourceType: "ItemImage", resourceId: image.id,
        after: {
          item: item.name, sku: item.sku, external: Boolean(image.url),
          mime: image.mime, sort: image.sort, imageCount,
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const setItemOnlineVisibility = define({
  name: "set_item_online_visibility",
  title: "Set item Online Shop visibility",
  description: "Show or hide one item (itemId) or many (itemIds, up to 500) in the Online Shop. All ids must belong to this business or nothing changes. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    itemId: jStr("One item id"),
    itemIds: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 500, description: "Many item ids (alternative to itemId)" },
    onlineVisible: jBool("True = show in the Online Shop, false = hide"),
    clientRef: jClientRef,
  }, ["onlineVisible"]),
  schema: z.strictObject({
    itemId: idArg.optional(),
    itemIds: z.array(idArg).min(1).max(500).optional(),
    onlineVisible: z.boolean(), clientRef: clientRefArg,
  }).refine((a) => Boolean(a.itemId) !== Boolean(a.itemIds),
    "Pass exactly one of itemId or itemIds"),
  run: async (ctx, args) => {
    await actorId(ctx);
    const ids = [...new Set(args.itemIds ?? [args.itemId!])];
    return idempotentTx(ctx, "set_item_online_visibility", args.clientRef, args, async (tx) => {
      const items = await tx.item.findMany({
        where: { id: { in: ids }, businessId: ctx.businessId, deletedAt: null },
        select: { id: true, name: true, sku: true, active: true, onlineVisible: true },
      });
      if (items.length !== ids.length) {
        const found = new Set(items.map((i) => i.id));
        const missing = ids.filter((id) => !found.has(id));
        throw new McpToolError(
          `${missing.length} item id(s) not found in this business (first: ${missing[0]}); nothing was changed`);
      }
      const changed = items.filter((i) => i.onlineVisible !== args.onlineVisible);
      if (changed.length) {
        await tx.item.updateMany({
          where: { id: { in: changed.map((i) => i.id) }, businessId: ctx.businessId },
          data: { onlineVisible: args.onlineVisible },
        });
      }
      const inactiveShown = args.onlineVisible ? items.filter((i) => !i.active).length : 0;
      const result = {
        onlineVisible: args.onlineVisible, requested: ids.length,
        updated: changed.length, alreadySet: ids.length - changed.length,
        ...(ids.length <= 50
          ? { items: items.map((i) => ({ id: i.id, name: i.name, sku: i.sku, active: i.active, onlineVisible: args.onlineVisible })) }
          : {}),
        ...(inactiveShown
          ? { warning: `${inactiveShown} item(s) are inactive, so the Online Shop will not show them until active` } : {}),
      };
      await idemRecord(tx, ctx, "set_item_online_visibility", args.clientRef, ids[0]);
      await auditMcp(tx, ctx, "set_item_online_visibility", {
        resourceType: "Item", resourceId: ids[0],
        after: {
          onlineVisible: args.onlineVisible, itemIds: ids, updated: changed.length,
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

// --- Credit / payable creation (receivable + payable loans) ----------------

const personArg = z.strictObject({
  name: text(120).min(1), phone: text(40).optional(),
});
const jPerson = (what: string) => ({
  type: "object",
  properties: { name: jStr(), phone: jStr("Matched to an existing contact with this phone, else saved as a new contact") },
  required: ["name"], additionalProperties: false,
  description: `Someone not saved yet (${what}); alternative to the contact id`,
});
const jCurrency = {
  type: "string", enum: [...CURRENCIES],
  description: "Defaults to the shop currency; a walletId must be in this currency",
};

/** The contact a credit/payable belongs to: an existing id (branch-checked),
 *  or a person saved now (found again by phone), as the app routes do. */
async function resolveDebtContact(
  tx: Tx, ctx: McpContext,
  opts: { contactId?: string; person?: { name: string; phone?: string }; type: "DEBTOR" | "CREDITOR"; branchId: string; currency: string; what: string },
) {
  if (opts.contactId) {
    const contact = await requireContact(tx, ctx.businessId, opts.contactId, opts.what);
    if (!contact.active) throw new McpToolError(`${opts.what} ${contact.name} is inactive`);
    assertBranchInScope(ctx, contact.branchId, opts.what);
    return contact;
  }
  const person = opts.person!;
  const phone = person.phone?.trim() || null;
  const known = phone
    ? await tx.contact.findFirst({ where: { businessId: ctx.businessId, phone, deletedAt: null } })
    : null;
  if (known) {
    if (!known.active) throw new McpToolError(`${opts.what} ${known.name} is inactive`);
    assertBranchInScope(ctx, known.branchId, opts.what);
    return known;
  }
  return tx.contact.create({
    data: {
      businessId: ctx.businessId, branchId: opts.branchId, name: person.name.trim(),
      phone, type: opts.type, currency: opts.currency,
    },
  });
}

/** The wallet a loan moves through — only when named (never guessed), and it
 *  must hold the record's currency so the ledger amount means the same. */
async function debtWallet(
  ctx: McpContext, tx: Tx, walletId: string | undefined, branchId: string, currency: string,
) {
  if (!walletId) return undefined;
  const wallet = await pickWallet(ctx, tx, { walletId, branchId });
  if (wallet.currency !== currency) {
    throw new McpToolError(`Wallet ${wallet.name} is ${wallet.currency}, but this record is ${currency}`);
  }
  return wallet;
}

const createCredit = define({
  name: "create_credit",
  title: "Create credit (receivable)",
  description: "Record money a customer/person owes the shop (a receivable): a credit sale or opening balance (no walletId, no cash moves), or a cash loan handed out (walletId = wallet the cash left, taken out now). customerId or person{name,phone}. Amount in currency units. Collect later with collect_credit. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    customerId: jStr("Customer/debtor contact id"), person: jPerson("the borrower"),
    amount: jPosMoney(), branchId: jStr(),
    walletId: jStr("Cash loan only: wallet the cash was handed out from"),
    date: jDate("Credit date YYYY-MM-DD, defaults to today"), creditDate: jDate("Alias of date"),
    dueDate: jDate("Due date YYYY-MM-DD"), currency: jCurrency,
    reference: jStr(), notes: jStr(), note: jStr("Alias of notes"), clientRef: jClientRef,
  }, ["amount"]),
  schema: z.strictObject({
    customerId: idArg.optional(), person: personArg.optional(),
    amount: posMoney, branchId: idArg.optional(), walletId: idArg.optional(),
    date: dateArg.optional(), creditDate: dateArg.optional(), dueDate: dateArg.optional(),
    currency: z.enum(CURRENCIES).optional(),
    reference: text(200).optional(), notes: text(1000).optional(), note: text(1000).optional(),
    clientRef: clientRefArg,
  }).refine((a) => Boolean(a.customerId) !== Boolean(a.person),
    "Pass exactly one of customerId or person")
    .refine((a) => !a.dueDate || a.dueDate >= (a.date ?? a.creditDate ?? todayBusinessDate()),
      "dueDate cannot be before the credit date"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = await requireBranchId(ctx, args.branchId);
    const date = args.date ?? args.creditDate ?? todayBusinessDate();
    return idempotentTx(ctx, "create_credit", args.clientRef, args, async (tx) => {
      const currency = args.currency ?? await businessCurrency(ctx.businessId, tx);
      const customer = await resolveDebtContact(tx, ctx, {
        contactId: args.customerId, person: args.person, type: "DEBTOR",
        branchId, currency, what: "Customer",
      });
      const wallet = await debtWallet(ctx, tx, args.walletId, branchId, currency);
      const rec = await createReceivable(tx, {
        businessId: ctx.businessId, branchId, userId, customerId: customer.id,
        amount: minor(args.amount), currency, creditDate: date, dueDate: args.dueDate,
        reference: args.reference?.trim() || undefined,
        notes: (args.notes ?? args.note)?.trim() || undefined,
        walletId: wallet?.id,
      });
      const result = {
        id: rec.id, txnNo: rec.txnNo, branchId, customerId: customer.id, customer: customer.name,
        amount: out(rec.originalAmount), remainingAmount: out(rec.remainingAmount),
        currency: rec.currency, creditDate: rec.creditDate, dueDate: rec.dueDate,
        status: rec.status, walletId: wallet?.id ?? null,
        kind: wallet ? "cash_loan" : "credit_record",
      };
      await idemRecord(tx, ctx, "create_credit", args.clientRef, rec.id);
      await auditMcp(tx, ctx, "create_credit", {
        branchId, resourceType: "Receivable", resourceId: rec.id,
        after: {
          txnNo: rec.txnNo, customer: customer.name, amount: args.amount, currency,
          wallet: wallet?.name ?? null, dueDate: args.dueDate ?? null,
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const createPayableTool = define({
  name: "create_payable",
  title: "Create payable (debt / loan owed by the shop)",
  description: "Record money the shop owes a supplier/lender (a payable/debt): supplier credit or an opening balance (no walletId, no cash moves), or a cash loan received (walletId = wallet the borrowed cash went into, added now). supplierId or person{name,phone}. Amount in currency units. Repay later with pay_supplier. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    supplierId: jStr("Supplier/creditor contact id"), person: jPerson("the lender"),
    amount: jPosMoney(), branchId: jStr(),
    walletId: jStr("Cash loan only: wallet the borrowed cash was received into"),
    date: jDate("Payable date YYYY-MM-DD, defaults to today"), payableDate: jDate("Alias of date"),
    dueDate: jDate("Due date YYYY-MM-DD"), currency: jCurrency,
    category: jStr(), reference: jStr(), notes: jStr(), note: jStr("Alias of notes"),
    clientRef: jClientRef,
  }, ["amount"]),
  schema: z.strictObject({
    supplierId: idArg.optional(), person: personArg.optional(),
    amount: posMoney, branchId: idArg.optional(), walletId: idArg.optional(),
    date: dateArg.optional(), payableDate: dateArg.optional(), dueDate: dateArg.optional(),
    currency: z.enum(CURRENCIES).optional(), category: text(120).optional(),
    reference: text(200).optional(), notes: text(1000).optional(), note: text(1000).optional(),
    clientRef: clientRefArg,
  }).refine((a) => Boolean(a.supplierId) !== Boolean(a.person),
    "Pass exactly one of supplierId or person")
    .refine((a) => !a.dueDate || a.dueDate >= (a.date ?? a.payableDate ?? todayBusinessDate()),
      "dueDate cannot be before the payable date"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = await requireBranchId(ctx, args.branchId);
    const date = args.date ?? args.payableDate ?? todayBusinessDate();
    return idempotentTx(ctx, "create_payable", args.clientRef, args, async (tx) => {
      const currency = args.currency ?? await businessCurrency(ctx.businessId, tx);
      const supplier = await resolveDebtContact(tx, ctx, {
        contactId: args.supplierId, person: args.person, type: "CREDITOR",
        branchId, currency, what: "Supplier",
      });
      const wallet = await debtWallet(ctx, tx, args.walletId, branchId, currency);
      const pay = await createPayable(tx, {
        businessId: ctx.businessId, branchId, userId, supplierId: supplier.id,
        amount: minor(args.amount), currency, payableDate: date, dueDate: args.dueDate,
        category: args.category?.trim() || undefined,
        reference: args.reference?.trim() || undefined,
        notes: (args.notes ?? args.note)?.trim() || undefined,
        walletId: wallet?.id,
      });
      const result = {
        id: pay.id, txnNo: pay.txnNo, branchId, supplierId: supplier.id, supplier: supplier.name,
        amount: out(pay.originalAmount), remainingAmount: out(pay.remainingAmount),
        currency: pay.currency, payableDate: pay.payableDate, dueDate: pay.dueDate,
        status: pay.status, walletId: wallet?.id ?? null,
        kind: wallet ? "cash_loan" : "payable_record",
      };
      await idemRecord(tx, ctx, "create_payable", args.clientRef, pay.id);
      await auditMcp(tx, ctx, "create_payable", {
        branchId, resourceType: "Payable", resourceId: pay.id,
        after: {
          txnNo: pay.txnNo, supplier: supplier.name, amount: args.amount, currency,
          wallet: wallet?.name ?? null, dueDate: args.dueDate ?? null,
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const adjustStock = define({
  name: "adjust_stock",
  title: "Adjust stock",
  description: "DESTRUCTIVE (confirm:true or preview confirmToken, admin included; reason required): adjust stock by signed quantity delta OR setTo counted quantity. IMEI-tracked items: pass imeis, one per unit changed. Pass clientRef to make a retry safe.",
  scope: "write",
  destructive: true,
  inputSchema: jObj({
    itemId: jStr(), branchId: jStr(),
    quantity: jInt("Signed delta; exactly one of quantity / setTo"),
    setTo: jInt("Counted quantity on the shelf; exactly one of quantity / setTo"),
    imeis: { type: "array", items: { type: "string" }, description: "IMEI-tracked items only: one IMEI/serial per unit added (new units) or removed (units in stock here)" },
    reason: jStr("Why the stock changed (required)"),
    confirm: jConfirm, preview: jPreview, confirmToken: jConfirmToken, clientRef: jClientRef,
  }, ["itemId", "reason"]),
  schema: z.strictObject({
    itemId: idArg, branchId: idArg.optional(),
    quantity: z.number().int().refine((n) => n !== 0, "quantity cannot be zero").optional(),
    setTo: z.number().int().min(0).max(1_000_000).optional(),
    imeis: z.array(text(40).min(1)).max(1000).optional(),
    reason: text(300).min(1), confirm: confirmArg,
    preview: previewArg, confirmToken: confirmTokenArg, clientRef: clientRefArg,
  }).refine((a) => (a.quantity === undefined) !== (a.setTo === undefined),
    "Pass exactly one of quantity (delta) or setTo (counted quantity)"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = await requireBranchId(ctx, args.branchId);
    return idempotentTx(ctx, "adjust_stock", args.clientRef, args, async (tx) => {
      const item = await requireItem(tx, ctx.businessId, args.itemId);
      if (!item.trackStock) throw new McpToolError(`${item.name} has unlimited quantity, so there is no stock to adjust`);
      const level = await tx.stockLevel.findUnique({
        where: { itemId_branchId: { itemId: item.id, branchId } }, select: { quantity: true },
      });
      const before = level?.quantity ?? 0;
      const delta = args.setTo !== undefined ? args.setTo - before : args.quantity!;
      // A tracked phone moves with its IMEI, exactly as the app's stock
      // adjustment does: in records the unit, out marks it removed, in the
      // same transaction as the stock movement.
      let imeis: string[] = [];
      if (item.trackSerial) {
        imeis = cleanImeis(args.imeis);
        if (delta === 0) {
          if (imeis.length) throw new McpToolError(`${item.name} is already at ${before}; no units move, so pass no imeis`);
        } else if (imeis.length !== Math.abs(delta)) {
          throw new McpToolError(
            `${item.name} is IMEI-tracked: pass imeis with the IMEI of each unit ${delta > 0 ? "added" : "removed"} (${Math.abs(delta)} needed, ${imeis.length} given). Use lookup_imei to check a unit first`);
        }
        const unit = { businessId: ctx.businessId, branchId, itemId: item.id, imeis, notes: args.reason };
        if (delta > 0) await receiveSerials(tx, unit);
        else if (delta < 0) await removeSerials(tx, unit);
      } else if (args.imeis?.length) {
        throw new McpToolError(`${item.name} is not IMEI-tracked; pass no imeis`);
      }
      let after = before;
      if (delta !== 0) {
        const moved = await moveStock(tx, {
          businessId: ctx.businessId, itemId: item.id, branchId,
          type: "ADJUSTMENT", quantity: delta, notes: args.reason, createdById: userId,
        });
        after = moved.qtyAfter;
      }
      const result = { itemId: item.id, name: item.name, branchId, before, delta, after, ...(imeis.length ? { imeis } : {}) };
      await idemRecord(tx, ctx, "adjust_stock", args.clientRef, item.id);
      await auditMcp(tx, ctx, "adjust_stock", {
        branchId, resourceType: "Item", resourceId: item.id, reason: args.reason,
        after: { item: item.name, sku: item.sku, before, delta, after, ...(imeis.length ? { imeis } : {}), ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

function contactCreateTool(name: "create_customer" | "create_supplier", type: "CUSTOMER" | "SUPPLIER") {
  const label = type === "CUSTOMER" ? "customer" : "supplier";
  return define({
    name,
    title: `Create ${label}`,
    description: `Create a ${label} contact. creditLimit is in currency units. Pass clientRef to make a retry safe.${type === "SUPPLIER" ? " supplier_type SALE (goods to sell) or SERVICE (repair parts) sets the report side purchases default to; leave it out if unknown and purchase_create will ask." : ""}`,
    scope: "write",
    inputSchema: jObj({
      name: jStr(), phone: jStr(), address: jStr(), telegram: jStr(), notes: jStr(),
      creditLimit: jMoney(), branchId: jStr("Branch this contact belongs to, if any"),
      ...(type === "SUPPLIER" ? { supplier_type: { type: "string", enum: ["SALE", "SERVICE"], description: "SALE = goods to sell, SERVICE = repair parts; omit if unknown" } } : {}),
      clientRef: jClientRef,
    }, ["name"]),
    schema: z.strictObject({
      name: text(200).min(1), phone: text(40).optional(), address: text(500).optional(),
      telegram: text(100).optional(), notes: text(1000).optional(),
      creditLimit: money.optional(), branchId: idArg.optional(),
      ...(type === "SUPPLIER" ? { supplier_type: z.enum(["SALE", "SERVICE"]).optional() } : {}),
      clientRef: clientRefArg,
    }),
    run: async (ctx, args) => {
      await actorId(ctx);
      const branchId = args.branchId ? await requireBranchId(ctx, args.branchId) : resolveBranchId(ctx, undefined);
      return idempotentTx(ctx, name, args.clientRef, args, async (tx) => {
        const contact = await tx.contact.create({
          data: {
            businessId: ctx.businessId, branchId, name: args.name.trim(), type,
            supplierType: type === "SUPPLIER" ? (args as { supplier_type?: "SALE" | "SERVICE" }).supplier_type ?? null : null,
            phone: args.phone?.trim() || null, address: args.address?.trim() || null,
            telegram: args.telegram?.trim() || null, notes: args.notes?.trim() || null,
            creditLimit: minor(args.creditLimit ?? 0),
            currency: await businessCurrency(ctx.businessId, tx),
          },
        });
        const result = contactOut(contact);
        await idemRecord(tx, ctx, name, args.clientRef, contact.id);
        await auditMcp(tx, ctx, name, {
          branchId, resourceType: "Contact", resourceId: contact.id,
          after: { name: contact.name, type, phone: contact.phone, ...idemAfter(args.clientRef, result, args) },
        });
        return idemReturn(args.clientRef, result);
      });
    },
  });
}

function contactUpdateTool(name: "update_customer" | "update_supplier", label: "Customer" | "Supplier") {
  return define({
    name,
    title: `Update ${label.toLowerCase()}`,
    description: `Update a ${label.toLowerCase()} (or any contact) by id: name, phone/address/telegram/notes (null clears), creditLimit, active${label === "Supplier" ? ", supplier_type (SALE = goods to sell, SERVICE = repair parts, null clears back to unset)" : ""}. Only the fields passed change. Pass clientRef to make a retry safe.`,
    scope: "write",
    inputSchema: jObj({
      id: jStr("Contact id"), name: jStr(),
      phone: { type: ["string", "null"] }, address: { type: ["string", "null"] },
      telegram: { type: ["string", "null"] }, notes: { type: ["string", "null"] },
      creditLimit: jMoney(), active: jBool(),
      ...(label === "Supplier" ? { supplier_type: { type: ["string", "null"], enum: ["SALE", "SERVICE", null], description: "SALE or SERVICE; null = unset (purchase_create will ask)" } } : {}),
      clientRef: jClientRef,
    }, ["id"]),
    schema: z.strictObject({
      id: idArg, name: text(200).min(1).optional(),
      phone: text(40).nullable().optional(), address: text(500).nullable().optional(),
      telegram: text(100).nullable().optional(), notes: text(1000).nullable().optional(),
      creditLimit: money.optional(), active: z.boolean().optional(),
      ...(label === "Supplier" ? { supplier_type: z.enum(["SALE", "SERVICE"]).nullable().optional() } : {}),
      clientRef: clientRefArg,
    }),
    run: async (ctx, args) => {
      await actorId(ctx);
      return idempotentTx(ctx, name, args.clientRef, args, async (tx) => {
        const before = await requireContact(tx, ctx.businessId, args.id, label);
        assertBranchInScope(ctx, before.branchId, label);
        const data: Record<string, unknown> = {};
        if (args.name !== undefined) data.name = args.name.trim();
        if (args.phone !== undefined) data.phone = args.phone?.trim() || null;
        if (args.address !== undefined) data.address = args.address?.trim() || null;
        if (args.telegram !== undefined) data.telegram = args.telegram?.trim() || null;
        if (args.notes !== undefined) data.notes = args.notes?.trim() || null;
        if (args.creditLimit !== undefined) data.creditLimit = minor(args.creditLimit);
        if (args.active !== undefined) data.active = args.active;
        const supplierType = (args as { supplier_type?: "SALE" | "SERVICE" | null }).supplier_type;
        if (supplierType !== undefined) data.supplierType = supplierType;
        if (Object.keys(data).length === 0) throw new McpToolError("Nothing to update: pass at least one field besides id");
        const contact = await tx.contact.update({ where: { id: before.id }, data });
        const result = contactOut(contact);
        await idemRecord(tx, ctx, name, args.clientRef, contact.id);
        await auditMcp(tx, ctx, name, {
          branchId: contact.branchId, resourceType: "Contact", resourceId: contact.id,
          after: {
            name: contact.name, type: contact.type,
            changes: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === "bigint" ? out(v) : v])),
            ...idemAfter(args.clientRef, result, args),
          },
        });
        return idemReturn(args.clientRef, result);
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Write tools: income / expense, repairs, partner jobs
// ---------------------------------------------------------------------------

function incomeExpenseTool(name: "record_expense" | "record_income", type: "EXPENSE" | "INCOME") {
  const isExpense = type === "EXPENSE";
  return define({
    name,
    title: isExpense ? "Record expense" : "Record income",
    description: `Record an ${isExpense ? "expense (money out)" : "income (money in)"} in currency units. walletId omitted only when unambiguous. Date defaults today.${isExpense ? " supplierId only tags; pay_supplier pays down debt." : ""} Pass clientRef to make a retry safe.`,
    scope: "write",
    inputSchema: jObj({
      category: jStr("Category name, e.g. Rent, Electricity, Other income"),
      amount: jPosMoney(), walletId: jStr(), branchId: jStr(),
      note: jStr(), date: jDate("YYYY-MM-DD, defaults to today"),
      ...(isExpense ? { supplierId: jStr("Supplier this expense was paid to (tag only; does not reduce a payable)") } : {}),
      clientRef: jClientRef,
    }, ["category", "amount"]),
    schema: z.strictObject({
      category: text(120).min(1), amount: posMoney, walletId: idArg.optional(),
      branchId: idArg.optional(), note: text(500).optional(), date: dateArg.optional(),
      ...(isExpense ? { supplierId: idArg.optional() } : {}),
      clientRef: clientRefArg,
    }) as z.ZodType<{ category: string; amount: number; walletId?: string; branchId?: string; note?: string; date?: string; supplierId?: string; clientRef?: string }>,
    run: async (ctx, args) => {
      const userId = await actorId(ctx);
      return idempotentTx(ctx, name, args.clientRef, args, async (tx) => {
        // Branch: explicit, else the named wallet's branch, else unambiguous.
        let branchId: string;
        if (args.branchId || !args.walletId) {
          branchId = await requireBranchId(ctx, args.branchId, tx);
        } else {
          const wallet = await tx.wallet.findFirst({
            where: { id: args.walletId, businessId: ctx.businessId, deletedAt: null },
            select: { branchId: true },
          });
          if (!wallet) throw new McpToolError("Wallet not found in this business");
          branchId = wallet.branchId
            ? await requireBranchId(ctx, wallet.branchId, tx)
            : await requireBranchId(ctx, undefined, tx);
        }
        const wallet = await pickWallet(ctx, tx, { walletId: args.walletId, branchId, exactBranch: true });
        if (args.supplierId) {
          const supplier = await requireContact(tx, ctx.businessId, args.supplierId, "Supplier");
          if (supplier.type !== "SUPPLIER") throw new McpToolError("supplierId is not a supplier contact");
        }
        const entry = await createIncomeExpenseEntry(tx, {
          businessId: ctx.businessId, branchId, userId, type,
          categoryName: args.category.trim(), amount: minor(args.amount),
          walletId: wallet.id, date: args.date ?? todayBusinessDate(),
          description: args.note?.trim() || undefined, supplierId: args.supplierId,
        });
        const result = {
          id: entry.id, txnNo: entry.txnNo, type, category: entry.categoryName,
          amount: out(entry.amount), walletId: wallet.id, wallet: wallet.name,
          branchId, date: entry.date, note: entry.description,
        };
        await idemRecord(tx, ctx, name, args.clientRef, entry.id);
        await auditMcp(tx, ctx, name, {
          branchId, resourceType: "IncomeExpense", resourceId: entry.id,
          after: { txnNo: entry.txnNo, type, category: entry.categoryName, amount: out(entry.amount), wallet: wallet.name, date: entry.date, ...idemAfter(args.clientRef, result, args) },
        });
        return idemReturn(args.clientRef, result);
      });
    },
  });
}

const createRepair = define({
  name: "create_repair",
  title: "Create repair job",
  description: "Take in a repair job. Give customerId, or customerName/customerPhone for a walk-in. estimatedCost (alias estimate) and depositAmount are in currency units; a deposit needs depositWalletId unless the shop records repair money separately. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    branchId: jStr(), customerId: jStr(), customerName: jStr(), customerPhone: jStr(),
    deviceBrand: jStr("e.g. Samsung"), deviceModel: jStr("e.g. Galaxy A15"), imei: jStr(),
    problem: jStr("The fault as reported"), issue: jStr("Alias of problem"),
    estimatedCost: jMoney("Quoted estimate"), estimate: jMoney("Alias of estimatedCost"),
    depositAmount: jMoney(), depositWalletId: jStr(),
    priority: { type: "string", enum: [...PRIORITIES] },
    accessories: jStr("What came in with it"), notes: jStr(), clientRef: jClientRef,
  }, ["deviceModel"]),
  schema: z.strictObject({
    branchId: idArg.optional(), customerId: idArg.optional(),
    customerName: text(200).optional(), customerPhone: text(40).optional(),
    deviceBrand: text(80).optional(), deviceModel: text(120).min(1), imei: text(40).optional(),
    problem: text(1000).optional(), issue: text(1000).optional(),
    estimatedCost: money.optional(), estimate: money.optional(),
    depositAmount: money.optional(), depositWalletId: idArg.optional(),
    priority: z.enum(PRIORITIES).optional(), accessories: text(300).optional(), notes: text(1000).optional(),
    clientRef: clientRefArg,
  }).refine((a) => Boolean(a.problem?.trim() || a.issue?.trim()), "problem (the fault) is required"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = await requireBranchId(ctx, args.branchId);
    return idempotentTx(ctx, "create_repair", args.clientRef, args, async (tx) => {
      let customerName = args.customerName?.trim() || undefined;
      let customerPhone = args.customerPhone?.trim() || undefined;
      if (args.customerId) {
        const customer = await requireContact(tx, ctx.businessId, args.customerId, "Customer");
        customerName = customerName ?? customer.name;
        customerPhone = customerPhone ?? customer.phone ?? undefined;
      }
      if (args.depositWalletId) await pickWallet(ctx, tx, { walletId: args.depositWalletId, branchId });
      const job = await createRepairJob(tx, {
        businessId: ctx.businessId, branchId, userId,
        customerId: args.customerId, customerName, customerPhone,
        deviceBrand: args.deviceBrand?.trim() ?? "", deviceModel: args.deviceModel.trim(),
        imei: args.imei?.trim() || undefined, accessories: args.accessories?.trim() || undefined,
        problem: (args.problem ?? args.issue)!.trim(), priority: args.priority,
        estimatedCost: minor(args.estimatedCost ?? args.estimate ?? 0),
        depositAmount: minor(args.depositAmount ?? 0), depositWalletId: args.depositWalletId,
        notes: args.notes?.trim() || undefined,
      });
      const result = {
        id: job.id, jobNo: job.jobNo, branchId, status: job.status,
        customerId: job.customerId, customerName: job.customerName, customerPhone: job.customerPhone,
        deviceBrand: job.deviceBrand, deviceModel: job.deviceModel, problem: job.problem,
        estimatedCost: out(job.estimatedCost), depositAmount: out(job.depositAmount), priority: job.priority,
      };
      await idemRecord(tx, ctx, "create_repair", args.clientRef, job.id);
      await auditMcp(tx, ctx, "create_repair", {
        branchId, resourceType: "RepairJob", resourceId: job.id,
        after: { jobNo: job.jobNo, customer: customerName, device: `${job.deviceBrand} ${job.deviceModel}`.trim(), estimatedCost: out(job.estimatedCost), deposit: out(job.depositAmount), ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

/** promised_date (YYYY-MM-DD, shop time) -> the promisedAt instant, midday shop time. */
function promisedAtOf(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const noonUtc = Date.UTC(y, m - 1, d, 12);
  return new Date(noonUtc - zoneOffsetMinutes(shopZone(), new Date(noonUtc)) * 60_000);
}

const updateRepairStatusTool = define({
  name: "update_repair_status",
  title: "Update repair status",
  description: `Move a repair job to a new status (${REPAIR_STATUSES.join(", ")}); status may be omitted to set technician/promised date only. Delivering collects the balance (finalCost + walletId unless paid/recorded separately). Collect without delivering via pay_repair. Pass clientRef to make a retry safe.`,
  scope: "write",
  inputSchema: jObj({
    id: jStr("Repair job id"),
    status: { type: "string", enum: [...REPAIR_STATUSES], description: "Omit to keep the current status" },
    finalCost: jMoney("The charge to the customer"), partsCost: jMoney("Internal parts cost"),
    walletId: jStr("Wallet the balance is collected into on DELIVERED"), notes: jStr(),
    technician_id: jStr("Staff user id of the technician"), technicianId: jStr("Alias of technician_id"),
    technician_name: { type: ["string", "null"], description: "Technician name (null clears); defaults to the technician_id user's name" },
    technicianName: { type: ["string", "null"], description: "Alias of technician_name" },
    promised_date: { type: ["string", "null"], pattern: "^\d{4}-\d{2}-\d{2}$", description: "Promised ready date YYYY-MM-DD, shop time (null clears)" },
    promisedDate: { type: ["string", "null"], pattern: "^\d{4}-\d{2}-\d{2}$", description: "Alias of promised_date" },
    clientRef: jClientRef,
  }, ["id"]),
  schema: z.strictObject({
    id: idArg, status: z.enum(REPAIR_STATUSES).optional(),
    finalCost: money.optional(), partsCost: money.optional(),
    walletId: idArg.optional(), notes: text(1000).optional(),
    technician_id: idArg.optional(), technicianId: idArg.optional(),
    technician_name: text(80).nullable().optional(), technicianName: text(80).nullable().optional(),
    promised_date: dateArg.nullable().optional(), promisedDate: dateArg.nullable().optional(),
    clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const technicianId = args.technician_id ?? args.technicianId;
    const technicianName = args.technician_name !== undefined ? args.technician_name : args.technicianName;
    const promisedDate = args.promised_date !== undefined ? args.promised_date : args.promisedDate;
    return idempotentTx(ctx, "update_repair_status", args.clientRef, args, async (tx) => {
      const before = await tx.repairJob.findFirst({
        where: { id: args.id, businessId: ctx.businessId, deletedAt: null },
        select: { id: true, jobNo: true, branchId: true, status: true, finalCost: true, paidAmount: true },
      });
      if (!before) throw new McpToolError("Repair job not found in this business");
      assertBranchInScope(ctx, before.branchId, "Repair job");
      if (args.walletId) await pickWallet(ctx, tx, { walletId: args.walletId, branchId: before.branchId });
      // A named technician must be a real user of this business; their name
      // is what technician performance is counted by, so record both.
      let techName = technicianName;
      if (technicianId) {
        const tech = await tx.user.findFirst({
          where: { id: technicianId, businessId: ctx.businessId, deletedAt: null },
          select: { id: true, name: true },
        });
        if (!tech) throw new McpToolError("technician_id is not a user in this business");
        if (techName === undefined) techName = tech.name;
      }
      // The status service also collects the balance on DELIVERED, so a
      // technician/promised-date-only edit on an already-delivered job with
      // money still owing must not run through it (it would demand a wallet
      // for a payment nobody asked to take).
      const deliveredUnpaid = before.status === "DELIVERED" && before.finalCost > before.paidAmount;
      const viaStatusService = args.status !== undefined || args.finalCost !== undefined
        || args.partsCost !== undefined
        || (technicianId !== undefined && !deliveredUnpaid);
      let job;
      if (viaStatusService) {
        job = await updateRepairStatus(tx, {
          businessId: ctx.businessId, userId, jobId: args.id,
          status: (args.status ?? before.status) as RepairStatus,
          finalCost: args.finalCost !== undefined ? minor(args.finalCost) : undefined,
          partsCost: args.partsCost !== undefined ? minor(args.partsCost) : undefined,
          technicianId, walletId: args.walletId, notes: args.notes?.trim() || undefined,
        });
      } else if (technicianId !== undefined) {
        job = await tx.repairJob.update({ where: { id: before.id }, data: { technicianId } });
      } else {
        job = await tx.repairJob.findFirstOrThrow({ where: { id: before.id } });
      }
      // technicianName / promisedAt live on the details service, not the
      // status service; same transaction, so the job never half-updates.
      if (techName !== undefined || promisedDate !== undefined || (!viaStatusService && args.notes !== undefined)) {
        job = await updateRepairDetails(tx, {
          businessId: ctx.businessId, userId, jobId: args.id,
          details: {
            ...(!viaStatusService && args.notes !== undefined ? { notes: args.notes.trim() || null } : {}),
            ...(techName !== undefined ? { technicianName: techName?.trim() || null } : {}),
            ...(promisedDate !== undefined
              ? { promisedAt: promisedDate ? promisedAtOf(promisedDate) : null } : {}),
          },
        });
      }
      const result = {
        id: job.id, jobNo: job.jobNo, branchId: job.branchId, status: job.status,
        estimatedCost: out(job.estimatedCost), finalCost: out(job.finalCost),
        partsCost: out(job.partsCost), paidAmount: out(job.paidAmount),
        balance: out(job.finalCost > job.paidAmount ? job.finalCost - job.paidAmount : 0n),
        technicianId: job.technicianId, technicianName: job.technicianName,
        promisedAt: job.promisedAt?.toISOString() ?? null,
      };
      await idemRecord(tx, ctx, "update_repair_status", args.clientRef, job.id);
      await auditMcp(tx, ctx, "update_repair_status", {
        branchId: job.branchId, resourceType: "RepairJob", resourceId: job.id,
        after: {
          jobNo: job.jobNo, from: before.status, to: job.status,
          finalCost: out(job.finalCost), paidAmount: out(job.paidAmount),
          technicianId: job.technicianId, technicianName: job.technicianName,
          promisedAt: job.promisedAt?.toISOString() ?? null,
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const payRepair = define({
  name: "pay_repair",
  title: "Collect repair payment",
  description: "Collect repair money without delivering (id or jobNo). Omit amount = whole balance; smaller = part payment. finalCost sets/corrects the charge before delivery. Money enters walletId unless repair money is recorded separately. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    id: jStr("Repair job id"), jobNo: jStr("Repair job number, e.g. MS0001"),
    amount: jPosMoney("Amount collected now; omit for the whole outstanding balance"),
    finalCost: jMoney("The charge to the customer, if not set yet"),
    walletId: jStr("Wallet the money enters"), note: jStr(),
    clientRef: jClientRef,
  }),
  schema: z.strictObject({
    id: idArg.optional(), jobNo: text(40).min(1).optional(),
    amount: posMoney.optional(), finalCost: money.optional(),
    walletId: idArg.optional(), note: text(500).optional(), clientRef: clientRefArg,
  }).refine((a) => Boolean(a.id) !== Boolean(a.jobNo), "Pass exactly one of id, jobNo"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    return idempotentTx(ctx, "pay_repair", args.clientRef, args, async (tx) => {
      const job = await tx.repairJob.findFirst({
        where: {
          businessId: ctx.businessId, deletedAt: null,
          ...(args.id ? { id: args.id } : { jobNo: args.jobNo }),
        },
      });
      if (!job) throw new McpToolError("Repair job not found in this business");
      assertBranchInScope(ctx, job.branchId, "Repair job");
      if (job.serialId) throw new McpToolError(`${job.jobNo} is a shop phone (trade-in): finish it from Purchases → Trade-in`);
      if (job.status === "CANCELLED") throw new McpToolError("A cancelled job cannot be paid");
      const finalCost: bigint = args.finalCost !== undefined ? minor(args.finalCost) : job.finalCost;
      if (finalCost <= 0n) throw new McpToolError("Set finalCost (what the repair costs) first");
      if (job.status === "DELIVERED" && finalCost !== job.finalCost) {
        throw new McpToolError("The charge cannot change once the phone has gone home");
      }
      if (finalCost < job.paidAmount) {
        throw new McpToolError("The charge is less than what has already been paid");
      }
      const balance: bigint = finalCost - job.paidAmount;
      const collect: bigint = args.amount !== undefined ? minor(args.amount) : balance;
      if (collect > balance) {
        throw new McpToolError(`Amount ${args.amount} exceeds the outstanding balance ${out(balance)} on ${job.jobNo}`);
      }
      const recordOnly = await repairRecordOnly(tx, ctx.businessId);
      const wallet = collect > 0n && !recordOnly
        ? await pickWallet(ctx, tx, { walletId: args.walletId, branchId: job.branchId })
        : undefined;
      let updated: typeof job;
      if (collect === balance) {
        // Whole balance: the app's own pay path, unchanged.
        updated = await payRepairBalance(tx, {
          businessId: ctx.businessId, userId, jobId: job.id,
          finalCost: args.finalCost !== undefined ? finalCost : undefined,
          walletId: wallet?.id,
        });
      } else {
        // Part payment: payRepairBalance only settles in full, so post the
        // same REPAIR_PAYMENT ledger entry it would and raise paidAmount by
        // the amount taken. The deposit was banked at drop-off and is
        // already inside paidAmount, so only this amount moves now.
        if (wallet) {
          await postLedger(tx, {
            businessId: ctx.businessId, walletId: wallet.id, direction: "DEBIT",
            amount: collect, refType: "REPAIR_PAYMENT", refId: job.id,
            description: `Repair ${job.jobNo} - ${job.deviceBrand} ${job.deviceModel}${args.note?.trim() ? ` (${args.note.trim()})` : ""}`,
            createdById: userId,
          });
        }
        updated = await tx.repairJob.update({
          where: { id: job.id },
          data: { finalCost, paidAmount: job.paidAmount + collect },
        });
        await audit(tx, {
          businessId: ctx.businessId, userId, branchId: job.branchId,
          action: "PAY", module: "repair", resourceType: "RepairJob", resourceId: job.id,
          before: { finalCost: job.finalCost.toString(), paidAmount: job.paidAmount.toString() },
          after: { finalCost: updated.finalCost.toString(), paidAmount: updated.paidAmount.toString(), collected: recordOnly ? "0" : collect.toString(), recordOnly, partial: true },
        });
      }
      const remaining: bigint = updated.finalCost > updated.paidAmount
        ? updated.finalCost - updated.paidAmount : 0n;
      const result = {
        id: updated.id, jobNo: updated.jobNo, branchId: updated.branchId, status: updated.status,
        collected: out(collect), finalCost: out(updated.finalCost),
        paidAmount: out(updated.paidAmount), balance: out(remaining),
        walletId: wallet?.id ?? null, wallet: wallet?.name ?? null, recordOnly,
      };
      await idemRecord(tx, ctx, "pay_repair", args.clientRef, updated.id);
      await auditMcp(tx, ctx, "pay_repair", {
        branchId: updated.branchId, resourceType: "RepairJob", resourceId: updated.id,
        after: { jobNo: updated.jobNo, collected: out(collect), finalCost: out(updated.finalCost), paidAmount: out(updated.paidAmount), wallet: wallet?.name ?? null, note: args.note?.trim() || null, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const PARTNER_STAGES = ["REQUESTED", "CHECKING", "WAITING", "APPROVED", "READY_TO_START", "IN_PROGRESS", "DONE", "CANNOT_REPAIR", "DECLINED"] as const;

const partnerJobUpdate = define({
  name: "partner_job_update",
  title: "Update partner repair job",
  description: "Update a partner-shop repair job (partner name + voucher): status, collected, cost, customerPrice, notes. Settled jobs locked; no settlement payment recorded. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    branchId: jStr("Branch whose partner workspace holds the job"),
    partner: jStr("Partner shop name, e.g. AC"), voucher: jStr("Job/voucher number"),
    status: { type: "string", enum: [...PARTNER_STAGES] },
    collected: jBool("True = handed back to the partner now; false = not collected"),
    cost: jMoney("Quote charged to the partner"), customerPrice: jMoney(),
    notes: jStr(), approvalRequired: jBool(), clientRef: jClientRef,
  }, ["partner", "voucher"]),
  schema: z.strictObject({
    branchId: idArg.optional(), partner: text(160).min(1), voucher: text(160).min(1),
    status: z.enum(PARTNER_STAGES).optional(), collected: z.boolean().optional(),
    cost: money.optional(), customerPrice: money.optional(),
    notes: text(1000).optional(), approvalRequired: z.boolean().optional(),
    clientRef: clientRefArg,
  }).refine((a) => a.status !== undefined || a.collected !== undefined || a.cost !== undefined
    || a.customerPrice !== undefined || a.notes !== undefined || a.approvalRequired !== undefined,
    "Pass at least one of status, collected, cost, customerPrice, notes, approvalRequired"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = await requireBranchId(ctx, args.branchId);
    const user = {
      id: userId, businessId: ctx.businessId, name: ctx.tokenName, username: "mcp",
      roleName: "MCP", permissions: [], allBranches: ctx.branchIds.length === 0,
      branchIds: ctx.branchIds, commissionRate: "0",
    };
    // Replay/conflict check first: the workspace save owns its transaction,
    // so the ClientOp claim is recorded after it (idemClaimAfter).
    const replay = await idemReplay(prisma, ctx, "partner_job_update", args.clientRef, args);
    if (replay) return replay;
    // Read-modify-write with the workspace revision; retry on a concurrent edit.
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      const workspace = await readPartnerWorkspace(ctx.businessId, branchId);
      const job = workspace.jobs.find((j) => j.no === args.voucher
        && j.shop.toLowerCase() === args.partner.trim().toLowerCase() && !j.deletedAt);
      if (!job) {
        const anyVoucher = workspace.jobs.find((j) => j.no === args.voucher && !j.deletedAt);
        throw new McpToolError(anyVoucher
          ? `Voucher ${args.voucher} belongs to partner ${anyVoucher.shop}, not ${args.partner}`
          : `No partner job ${args.voucher} for ${args.partner} in this branch's workspace`);
      }
      if (job.receipt) throw new McpToolError(`Job ${job.no} is settled (${job.receipt}) and locked`);
      const updatedJob = {
        ...job,
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.collected === true && !job.deliveredAt ? { deliveredAt: new Date().toISOString() } : {}),
        ...(args.collected === false ? { deliveredAt: undefined } : {}),
        ...(args.cost !== undefined ? { quote: minorToDecimalString(minor(args.cost)) } : {}),
        ...(args.customerPrice !== undefined ? { customerPrice: minorToDecimalString(minor(args.customerPrice)) } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.approvalRequired !== undefined ? { approvalRequired: args.approvalRequired } : {}),
      };
      try {
        const saved = await savePartnerWorkspace(user, branchId, {
          revision: workspace.revision,
          partners: workspace.partners,
          jobs: workspace.jobs.map((j) => (j.no === job.no ? updatedJob : j)),
        });
        const after = saved.jobs.find((j) => j.no === job.no)!;
        const result: Record<string, unknown> = {
          partner: job.shop, voucher: job.no, branchId, status: after.status,
          collected: Boolean(after.deliveredAt), deliveredAt: after.deliveredAt ?? null,
          cost: after.quote ? out(toMinor(after.quote)) : 0,
          customerPrice: after.customerPrice ? out(toMinor(after.customerPrice)) : null,
          model: after.model, owner: after.owner, revision: saved.revision,
        };
        if (args.clientRef) {
          // Claim + audit (with the replayable result) in one transaction.
          return idemClaimAfter(ctx, "partner_job_update", args.clientRef, args, job.no, result,
            { branchId, resourceType: "PartnerJob" });
        }
        const auditWarning = await auditBestEffort(ctx, "partner_job_update", {
          branchId, resourceType: "PartnerJob", resourceId: job.no,
          after: {
            partner: job.shop, voucher: job.no, status: after.status,
            collected: Boolean(after.deliveredAt), deliveredAt: after.deliveredAt ?? null,
            quote: after.quote ? out(toMinor(after.quote)) : 0, revision: saved.revision,
          },
        });
        return { ...result, ...(auditWarning ? { auditWarning } : {}) };
      } catch (e) {
        lastError = e;
        if (e instanceof ApiError && e.status === 409 && attempt < 2) continue;
        throw e;
      }
    }
    throw lastError;
  },
});

// ---------------------------------------------------------------------------
// Write tools: wallets, biller float, purchases
// ---------------------------------------------------------------------------

const walletTransfer = define({
  name: "wallet_transfer",
  title: "Transfer between wallets",
  description: "DESTRUCTIVE (confirm:true or preview confirmToken, admin included): move money between wallets (fee charged on top to source; cross-currency needs rate). Amounts in currency units. Pass clientRef to make a retry safe.",
  scope: "write",
  destructive: true,
  inputSchema: jObj({
    fromWalletId: jStr("Source wallet id"), from: jStr("Alias of fromWalletId"),
    toWalletId: jStr("Destination wallet id"), to: jStr("Alias of toWalletId"),
    amount: jPosMoney(), fee: jMoney("Fee taken from the source on top of the amount"),
    rate: jStr("Exchange rate for cross-currency transfers"), reference: jStr(), notes: jStr(),
    confirm: jConfirm, preview: jPreview, confirmToken: jConfirmToken, clientRef: jClientRef,
  }, ["amount"]),
  schema: z.strictObject({
    fromWalletId: idArg.optional(), from: idArg.optional(),
    toWalletId: idArg.optional(), to: idArg.optional(),
    amount: posMoney, fee: money.optional(), rate: text(40).optional(),
    reference: text(200).optional(), notes: text(500).optional(),
    confirm: confirmArg, preview: previewArg, confirmToken: confirmTokenArg, clientRef: clientRefArg,
  }).refine((a) => Boolean(a.fromWalletId ?? a.from) && Boolean(a.toWalletId ?? a.to),
    "fromWalletId and toWalletId are required"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const fromWalletId = (args.fromWalletId ?? args.from)!;
    const toWalletId = (args.toWalletId ?? args.to)!;
    return idempotentTx(ctx, "wallet_transfer", args.clientRef, args, async (tx) => {
      const source = await pickWallet(ctx, tx, { walletId: fromWalletId });
      const dest = await pickWallet(ctx, tx, { walletId: toWalletId });
      const transfer = await createTransfer(tx, {
        businessId: ctx.businessId, userId, sourceWalletId: fromWalletId, destWalletId: toWalletId,
        amount: minorToDecimalString(minor(args.amount)),
        fee: minorToDecimalString(minor(args.fee ?? 0)),
        rate: args.rate?.trim() || undefined,
        reference: args.reference?.trim() || undefined, notes: args.notes?.trim() || undefined,
      });
      const [sourceAfter, destAfter] = await Promise.all([
        tx.wallet.findUnique({ where: { id: fromWalletId }, select: { currentBalance: true } }),
        tx.wallet.findUnique({ where: { id: toWalletId }, select: { currentBalance: true } }),
      ]);
      const result = {
        id: transfer.id, txnNo: transfer.txnNo,
        fromWalletId, from: source.name, toWalletId, to: dest.name,
        amount: args.amount, fee: out(transfer.fee), destAmount: out(transfer.destAmount),
        rate: transfer.rate, status: transfer.status,
        fromBalance: out(sourceAfter?.currentBalance), toBalance: out(destAfter?.currentBalance),
      };
      await idemRecord(tx, ctx, "wallet_transfer", args.clientRef, transfer.id);
      await auditMcp(tx, ctx, "wallet_transfer", {
        branchId: source.branchId, resourceType: "WalletTransfer", resourceId: transfer.id,
        after: {
          txnNo: transfer.txnNo, from: source.name, to: dest.name,
          amount: args.amount, fee: args.fee ?? 0, destAmount: out(transfer.destAmount),
          ...idemAfter(args.clientRef, result, args),
        },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const walletAdjust = define({
  name: "wallet_adjust",
  title: "Adjust wallet balance",
  description: "DESTRUCTIVE (confirm:true or preview confirmToken, admin included; reason required): signed wallet balance adjustment (positive adds, negative removes). Only to correct to a counted balance.",
  scope: "write",
  destructive: true,
  inputSchema: jObj({
    walletId: jStr(), amount: { type: "number", description: "Signed delta in currency units, non-zero" },
    reason: jStr("Why the balance is being adjusted (required)"),
    confirm: jConfirm, preview: jPreview, confirmToken: jConfirmToken, clientRef: jClientRef,
  }, ["walletId", "amount", "reason"]),
  schema: z.strictObject({
    walletId: idArg,
    amount: z.number().finite().refine((n) => n !== 0, "amount cannot be zero").refine((n) => Math.abs(n) <= 1e12),
    reason: text(300).min(3), confirm: confirmArg,
    preview: previewArg, confirmToken: confirmTokenArg, clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    return idempotentTx(ctx, "wallet_adjust", args.clientRef, args, async (tx) => {
      const wallet = await pickWallet(ctx, tx, { walletId: args.walletId });
      const delta = minor(args.amount);
      const { entry, wallet: after } = await postLedger(tx, {
        businessId: ctx.businessId, walletId: wallet.id,
        direction: delta > 0n ? "DEBIT" : "CREDIT",
        amount: delta > 0n ? delta : -delta,
        refType: "ADJUSTMENT", description: args.reason.trim(),
        createdById: userId, allowNegative: true,
      });
      const result = {
        walletId: wallet.id, wallet: wallet.name, delta: args.amount,
        balanceAfter: out(after.currentBalance), ledgerEntryId: entry.id,
      };
      await idemRecord(tx, ctx, "wallet_adjust", args.clientRef, wallet.id);
      await auditMcp(tx, ctx, "wallet_adjust", {
        branchId: wallet.branchId, resourceType: "Wallet", resourceId: wallet.id, reason: args.reason.trim(),
        after: { wallet: wallet.name, delta: args.amount, balanceAfter: out(after.currentBalance), ledgerEntryId: entry.id, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const billerTopup = define({
  name: "biller_topup",
  title: "Top up biller float",
  description: "Buy biller float: balance rises by amount (face value), cashAmount leaves the wallet (defaults to the biller deal or face value). Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    billerId: jStr(), amount: jPosMoney("Face value of float bought"),
    cashAmount: jMoney("Cash paid; defaults to the refill deal / face value"),
    walletId: jStr(), branchId: jStr(), note: jStr(), date: jDate("Earlier business day, YYYY-MM-DD"),
    clientRef: jClientRef,
  }, ["billerId", "amount"]),
  schema: z.strictObject({
    billerId: idArg, amount: posMoney, cashAmount: money.optional(),
    walletId: idArg.optional(), branchId: idArg.optional(), note: text(300).optional(), date: dateArg.optional(),
    clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    return idempotentTx(ctx, "biller_topup", args.clientRef, args, async (tx) => {
      const biller = await tx.biller.findFirst({
        where: { id: args.billerId, businessId: ctx.businessId, deletedAt: null },
      });
      if (!biller) throw new McpToolError("Biller not found in this business");
      assertBranchInScope(ctx, biller.branchId, "Biller");
      const branchId = args.branchId
        ? await requireBranchId(ctx, args.branchId, tx)
        : biller.branchId ?? resolveBranchId(ctx, undefined);
      const face = minor(args.amount);
      let cash: bigint;
      if (args.cashAmount !== undefined) {
        cash = minor(args.cashAmount);
      } else if (biller.refillPercent) {
        const faceNum = Number(face);
        cash = BigInt(Math.round(biller.refillMode === "BONUS"
          ? faceNum / (1 + biller.refillPercent / 100)
          : faceNum * (1 - biller.refillPercent / 100)));
      } else {
        cash = face;
      }
      const wallet = cash > 0n
        ? await pickWallet(ctx, tx, { walletId: args.walletId, branchId: branchId ?? undefined })
        : undefined;
      const record = await recordBillerTxn(tx, {
        businessId: ctx.businessId, userId, branchId: branchId ?? undefined,
        billerId: biller.id, kind: "TOPUP", faceAmount: face, cashAmount: cash,
        walletId: wallet?.id, note: args.note?.trim() || undefined,
        date: args.date && args.date < todayBusinessDate() ? args.date : undefined,
      });
      const result = {
        id: record.id, txnNo: record.txnNo, billerId: biller.id, biller: biller.name,
        faceAmount: out(face), cashAmount: out(cash), profit: out(record.profit),
        balanceAfter: out(record.balanceAfter), walletId: wallet?.id ?? null,
      };
      await idemRecord(tx, ctx, "biller_topup", args.clientRef, record.id);
      await auditMcp(tx, ctx, "biller_topup", {
        branchId: record.branchId, resourceType: "BillerTxn", resourceId: record.id,
        after: { txnNo: record.txnNo, biller: biller.name, face: out(face), cash: out(cash), profit: out(record.profit), balanceAfter: out(record.balanceAfter), wallet: wallet?.name, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const lineArg = z.strictObject({
  itemId: idArg, qty: z.number().int().min(1).max(1_000_000),
  imeis: z.array(text(40).min(1)).max(1000).optional(), note: text(300).optional(),
});
const jLine = (priceField: string, priceDesc: string) => ({
  type: "object",
  properties: {
    itemId: jStr(), qty: { type: "integer", minimum: 1 },
    [priceField]: jMoney(priceDesc),
    imeis: { type: "array", items: { type: "string" }, description: "One IMEI/serial per unit for IMEI-tracked items" },
    note: jStr(),
  },
  required: ["itemId", "qty"], additionalProperties: false,
});

const purchaseCreate = define({
  name: "purchase_create",
  title: "Create purchase",
  description: "Buy stock in: stock rises, paid part leaves a wallet, unpaid becomes a supplier payable. purpose SALE/SERVICE (report side; omitted = supplier type, unset = error asking). Always recorded today. Amounts in currency units. Pass clientRef to make a retry safe. See maharpos://guide.",
  scope: "write",
  inputSchema: jObj({
    supplierId: jStr(), branchId: jStr(),
    items: { type: "array", minItems: 1, items: jLine("cost", "Unit cost; defaults to the item's cost price") },
    discount: jMoney(), paidAmount: jMoney(), walletId: jStr(),
    purpose: { type: "string", enum: ["SALE", "SERVICE"], description: "Report side; omit to use the supplier's supplier_type" },
    date: jDate("Ignored: a purchase is always recorded today (shop time), never backdated to the day the goods were bought"), dueDate: jDate("Payable due date"),
    reference: jStr(), notes: jStr(), clientRef: jClientRef,
  }, ["items"]),
  schema: z.strictObject({
    supplierId: idArg.optional(), branchId: idArg.optional(),
    items: z.array(lineArg.extend({ cost: money.optional() })).min(1).max(200),
    discount: money.optional(), paidAmount: money.optional(), walletId: idArg.optional(),
    purpose: z.enum(["SALE", "SERVICE"]).optional(),
    date: dateArg.optional(), dueDate: dateArg.optional(),
    reference: text(200).optional(), notes: text(1000).optional(), clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const branchId = await requireBranchId(ctx, args.branchId);
    return idempotentTx(ctx, "purchase_create", args.clientRef, args, async (tx) => {
      if (args.supplierId) {
        const supplier = await requireContact(tx, ctx.businessId, args.supplierId, "Supplier");
        if (supplier.type !== "SUPPLIER") throw new McpToolError("supplierId is not a supplier contact");
      }
      const items = await tx.item.findMany({
        where: { businessId: ctx.businessId, deletedAt: null, id: { in: args.items.map((l) => l.itemId) } },
        select: { id: true, name: true, costPrice: true },
      });
      const byId = new Map(items.map((i) => [i.id, i]));
      const lines = args.items.map((l) => {
        const item = byId.get(l.itemId);
        if (!item) throw new McpToolError(`Item ${l.itemId} not found in this business`);
        return {
          itemId: l.itemId, quantity: l.qty,
          unitPrice: l.cost !== undefined ? minor(l.cost) : item.costPrice,
          imeis: l.imeis, note: l.note,
        };
      });
      const discount = minor(args.discount ?? 0);
      const total = lines.reduce((sum, l) => sum + BigInt(l.quantity) * l.unitPrice, 0n) - discount;
      const paidAmount = args.paidAmount !== undefined ? minor(args.paidAmount) : args.walletId ? total : 0n;
      const wallet = paidAmount > 0n
        ? await pickWallet(ctx, tx, { walletId: args.walletId, branchId })
        : undefined;
      const purchase = await createPurchase(tx, {
        businessId: ctx.businessId, branchId, userId,
        date: args.date ?? todayBusinessDate(), supplierId: args.supplierId,
        lines, discount, paidAmount, walletId: wallet?.id, dueDate: args.dueDate, line: args.purpose,
        reference: args.reference?.trim() || undefined, notes: args.notes?.trim() || undefined,
      });
      const result = {
        id: purchase.id, txnNo: purchase.txnNo, branchId, supplierId: purchase.supplierId,
        subtotal: out(purchase.subtotal), discount: out(purchase.discount), total: out(purchase.total),
        paidAmount: out(purchase.paidAmount), unpaidAmount: out(purchase.total - purchase.paidAmount),
        paymentStatus: purchase.paymentStatus, walletId: wallet?.id ?? null,
        payableId: purchase.payableId ?? null, date: purchase.date, purpose: purchase.line,
        // The paid part is already filed as the outgoing/expense record
        // (Daily Sale/Service) by createPurchase — nothing more to add.
        expenseId: purchase.expenseId ?? null,
        ...(purchase.dateAdjusted ? { dateNote: purchaseDateNote(purchase.requestedDate, purchase.date) } : {}),
      };
      await idemRecord(tx, ctx, "purchase_create", args.clientRef, purchase.id);
      await auditMcp(tx, ctx, "purchase_create", {
        branchId, resourceType: "Purchase", resourceId: purchase.id,
        after: { txnNo: purchase.txnNo, total: out(purchase.total), paidAmount: out(purchase.paidAmount), lines: lines.length, supplierId: args.supplierId ?? null, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const linkPurchaseExpense = define({
  name: "link_purchase_expense",
  title: "Link purchase to expense",
  description: "Backfill: link an existing paid purchase (purchaseId or txnNo like PUR-000027) to its Daily Sale/Service Expense record without moving wallet money again. Use when the wallet already shows the purchase payment outgoing but no expense exists; never use record_expense for that (it deducts the wallet again). Amount = the purchase paidAmount, date = purchase date, description carries the PUR number and supplier. One expense per purchase; repeating returns the existing one. Older purchases allowed. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    purchaseId: jStr("Purchase id (alternative to txnNo)"),
    txnNo: jStr("Purchase number, e.g. PUR-000027 (alternative to purchaseId)"),
    purpose: { type: "string", enum: ["SALE", "SERVICE"], description: "Report side; omit to use the purchase's own side" },
    clientRef: jClientRef,
  }),
  schema: z.strictObject({
    purchaseId: idArg.optional(), txnNo: text(40).min(1).optional(),
    purpose: z.enum(["SALE", "SERVICE"]).optional(), clientRef: clientRefArg,
  }).refine((v) => Boolean(v.purchaseId || v.txnNo), { message: "purchaseId or txnNo is required" }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    return idempotentTx(ctx, "link_purchase_expense", args.clientRef, args, async (tx) => {
      const purchase = await tx.purchase.findFirst({
        where: {
          businessId: ctx.businessId, deletedAt: null,
          ...(args.purchaseId ? { id: args.purchaseId } : { txnNo: args.txnNo }),
        },
        select: { id: true, txnNo: true, branchId: true, paidAmount: true, date: true, line: true },
      });
      if (!purchase) throw new McpToolError("Purchase not found in this business");
      if (args.purchaseId && args.txnNo && purchase.txnNo !== args.txnNo) {
        throw new McpToolError("purchaseId and txnNo name different purchases; nothing was linked");
      }
      assertBranchInScope(ctx, purchase.branchId, "Purchase");
      const before = await tx.incomeExpense.findUnique({
        where: { purchaseId: purchase.id }, select: { id: true, status: true },
      });
      const expense = await recordPurchaseExpense(tx, {
        businessId: ctx.businessId, userId, purchaseId: purchase.id,
        line: args.purpose, backfill: true,
      });
      if (!expense) throw new McpToolError(`${purchase.txnNo} has no paid amount to link to expense`);
      const result = {
        purchaseId: purchase.id, txnNo: purchase.txnNo,
        expenseId: expense.id, expenseTxnNo: expense.txnNo,
        category: expense.categoryName, amount: out(expense.amount),
        date: expense.date, description: expense.description,
        walletId: expense.walletId, walletMoved: false,
        alreadyLinked: Boolean(before && before.status !== "REVERSED"),
      };
      await idemRecord(tx, ctx, "link_purchase_expense", args.clientRef, expense.id);
      await auditMcp(tx, ctx, "link_purchase_expense", {
        branchId: purchase.branchId, resourceType: "IncomeExpense", resourceId: expense.id,
        after: { purchase: purchase.txnNo, expense: expense.txnNo, category: expense.categoryName, amount: out(expense.amount), alreadyLinked: result.alreadyLinked, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const paySupplier = define({
  name: "pay_supplier",
  title: "Pay supplier",
  description: "Pay a supplier payable (payableId, amount defaults to full balance; or supplierId + amount, oldest first). Money leaves walletId. Amount in currency units. Pass clientRef to make a retry safe.",
  scope: "write",
  inputSchema: jObj({
    payableId: jStr("Payable to pay"), supplierId: jStr("Supplier whose open payables to pay"),
    amount: jPosMoney("Amount paid; defaults to the payable's remaining balance with payableId, required with supplierId"),
    walletId: jStr("Wallet the money leaves"), branchId: jStr(),
    date: jDate("YYYY-MM-DD, defaults to today"), note: jStr(), notes: jStr("Alias of note"),
    clientRef: jClientRef,
  }),
  schema: z.strictObject({
    payableId: idArg.optional(), supplierId: idArg.optional(),
    amount: posMoney.optional(), walletId: idArg.optional(), branchId: idArg.optional(),
    date: dateArg.optional(), note: text(500).optional(), notes: text(500).optional(),
    clientRef: clientRefArg,
  }).refine((a) => Boolean(a.payableId || a.supplierId), "Pass payableId, or supplierId with amount")
    .refine((a) => Boolean(a.payableId) || a.amount !== undefined, "amount is required with supplierId"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const date = args.date ?? todayBusinessDate();
    const note = (args.note ?? args.notes)?.trim() || undefined;
    return idempotentTx(ctx, "pay_supplier", args.clientRef, args, async (tx) => {
      type Open = { id: string; txnNo: string; branchId: string; supplierId: string; remainingAmount: bigint };
      let payables: Open[];
      let supplierName: string | undefined;
      if (args.payableId) {
        const pay = await tx.payable.findFirst({
          where: { id: args.payableId, businessId: ctx.businessId, deletedAt: null },
          select: { id: true, txnNo: true, branchId: true, supplierId: true, remainingAmount: true },
        });
        if (!pay) throw new McpToolError("Payable not found in this business");
        if (args.supplierId && pay.supplierId !== args.supplierId) {
          throw new McpToolError(`Payable ${pay.txnNo} belongs to a different supplier`);
        }
        payables = [pay];
      } else {
        const supplier = await requireContact(tx, ctx.businessId, args.supplierId!, "Supplier");
        if (supplier.type !== "SUPPLIER" && supplier.type !== "CREDITOR") throw new McpToolError("supplierId is not a supplier or creditor contact");
        supplierName = supplier.name;
        const branchId = args.branchId ? await requireBranchId(ctx, args.branchId, tx) : undefined;
        payables = await tx.payable.findMany({
          where: {
            businessId: ctx.businessId, supplierId: supplier.id, deletedAt: null,
            status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] }, remainingAmount: { gt: 0n },
            ...(branchId ? { branchId } : ctx.branchIds.length ? { branchId: { in: ctx.branchIds } } : {}),
          },
          orderBy: [{ payableDate: "asc" }, { createdAt: "asc" }],
          select: { id: true, txnNo: true, branchId: true, supplierId: true, remainingAmount: true },
        });
        if (payables.length === 0) throw new McpToolError(`${supplier.name} has no open payable in this token's scope`);
      }
      for (const pay of payables) assertBranchInScope(ctx, pay.branchId, "Payable");
      if (args.branchId && args.payableId) {
        const branchId = await requireBranchId(ctx, args.branchId, tx);
        if (payables[0].branchId !== branchId) throw new McpToolError(`Payable ${payables[0].txnNo} is in a different branch`);
      }
      const owed = payables.reduce((sum, pay) => sum + pay.remainingAmount, 0n);
      const amount = args.amount !== undefined ? minor(args.amount) : owed;
      if (amount <= 0n) throw new McpToolError("This payable is already fully paid");
      if (amount > owed) {
        throw new McpToolError(`Payment ${out(amount)} exceeds the open balance ${out(owed)}`);
      }
      if (!supplierName) {
        supplierName = (await requireContact(tx, ctx.businessId, payables[0].supplierId, "Supplier")).name;
      }
      const wallet = await pickWallet(ctx, tx, { walletId: args.walletId, branchId: payables[0].branchId });
      let left = amount;
      const payments: { payableId: string; txnNo: string; amount: number; remainingAfter: number; paymentId: string }[] = [];
      for (const pay of payables) {
        if (left <= 0n) break;
        const take = left < pay.remainingAmount ? left : pay.remainingAmount;
        // payPayable reduces the payable, posts the wallet ledger entry,
        // records the expense for a credit purchase, and audits — the same
        // path as the app's payables/[id]/payments route.
        const payment = await payPayable(tx, {
          payableId: pay.id, amount: take, walletId: wallet.id, date,
          notes: note, userId, businessId: ctx.businessId,
        });
        payments.push({
          payableId: pay.id, txnNo: pay.txnNo, amount: out(take),
          remainingAfter: out(pay.remainingAmount - take), paymentId: payment.id,
        });
        left -= take;
      }
      const result = {
        amount: out(amount), walletId: wallet.id, wallet: wallet.name, date,
        supplierId: payables[0].supplierId, supplier: supplierName,
        branchId: payables[0].branchId, payments,
        remainingOwed: out(owed - amount),
      };
      await idemRecord(tx, ctx, "pay_supplier", args.clientRef, payments[0].paymentId);
      await auditMcp(tx, ctx, "pay_supplier", {
        branchId: payables[0].branchId, resourceType: "PayablePayment", resourceId: payments[0].paymentId,
        after: { amount: out(amount), supplier: supplierName, wallet: wallet.name, date, payments, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

// ---------------------------------------------------------------------------
// Sale tools
// ---------------------------------------------------------------------------

/** create_sale keeps its own clientRef on Sale; the payload hash in the MCP
 *  audit row gives it the same same-key/different-payload conflict as the
 *  ClientOp tools. Sales recorded outside MCP (no such audit row) and sales
 *  from before payload hashes replay unchecked, as they always did. */
async function assertSalePayload(
  db: Db, ctx: McpContext, args: Record<string, unknown>,
): Promise<void> {
  const auditRow = await db.auditLog.findFirst({
    where: {
      businessId: ctx.businessId, action: "mcp.create_sale",
      after: { contains: `"clientRef":${JSON.stringify(args.clientRef)}` },
    },
    orderBy: { createdAt: "desc" }, select: { after: true },
  });
  try {
    const after = auditRow?.after ? JSON.parse(auditRow.after) as Record<string, unknown> : undefined;
    if (typeof after?.payloadHash === "string" && after.payloadHash !== payloadHash(args)) {
      throw new McpToolError(
        `IDEMPOTENCY_CONFLICT: clientRef ${String(args.clientRef)} was already used for create_sale with different arguments; use a fresh clientRef for a different sale`);
    }
  } catch (e) {
    if (e instanceof McpToolError) throw e;
  }
}

const createSaleTool = define({
  name: "create_sale",
  title: "Create sale",
  description: "Ring up a sale: stock falls, money received enters a wallet, unpaid becomes customer credit. payment.mode cash/credit/partial. clientRef REQUIRED and idempotent. apply_tax omitted = shop setting. Amounts in currency units. See guide.",
  scope: "sale",
  inputSchema: jObj({
    branchId: jStr(), customerId: jStr(),
    items: { type: "array", minItems: 1, items: jLine("price", "Unit selling price; defaults to the item's selling price") },
    discount: jMoney(),
    payment: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["cash", "credit", "partial"] },
        walletId: jStr("Wallet the money enters"),
        paidAmount: jMoney("Received now (partial mode)"),
      },
      required: ["mode"], additionalProperties: false,
    },
    apply_tax: jBool("Take tax on this sale; omit to follow the shop's tax setting"),
    clientRef: jStr("Unique idempotency key for this sale, e.g. a UUID: repeating it with the same arguments returns the original sale; with different arguments it is an IDEMPOTENCY_CONFLICT error"),
    date: jDate("YYYY-MM-DD, defaults to today"), dueDate: jDate("Credit due date"),
    reference: jStr(), notes: jStr(),
  }, ["items", "clientRef"]),
  schema: z.strictObject({
    branchId: idArg.optional(), customerId: idArg.optional(),
    items: z.array(lineArg.extend({ price: money.optional() })).min(1).max(200),
    discount: money.optional(),
    payment: z.strictObject({
      mode: z.enum(["cash", "credit", "partial"]),
      walletId: idArg.optional(), paidAmount: money.optional(),
    }).optional(),
    apply_tax: z.boolean().optional(),
    clientRef: text(200).min(1),
    date: dateArg.optional(), dueDate: dateArg.optional(),
    reference: text(200).optional(), notes: text(1000).optional(),
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const existing = await prisma.sale.findFirst({
      where: { businessId: ctx.businessId, clientRef: args.clientRef },
    });
    if (existing) {
      assertBranchInScope(ctx, existing.branchId, "Sale");
      await assertSalePayload(prisma, ctx, args);
      return { ...saleOut(existing), idempotent: true };
    }
    const branchId = await requireBranchId(ctx, args.branchId);
    const mode = args.payment?.mode ?? "cash";
    try {
      return await prisma.$transaction(async (tx) => {
        const raced = await tx.sale.findFirst({
          where: { businessId: ctx.businessId, clientRef: args.clientRef },
        });
        if (raced) {
          await assertSalePayload(tx, ctx, args);
          return { ...saleOut(raced), idempotent: true };
        }
        if (args.customerId) await requireContact(tx, ctx.businessId, args.customerId, "Customer");
        const items = await tx.item.findMany({
          where: { businessId: ctx.businessId, deletedAt: null, id: { in: args.items.map((l) => l.itemId) } },
          select: { id: true, name: true, sellingPrice: true },
        });
        const byId = new Map(items.map((i) => [i.id, i]));
        const warnings: string[] = [];
        const lines = args.items.map((l) => {
          const item = byId.get(l.itemId);
          if (!item) throw new McpToolError(`Item ${l.itemId} not found in this business`);
          const unitPrice = l.price !== undefined ? minor(l.price) : item.sellingPrice;
          if (unitPrice === 0n) warnings.push(`${item.name} sold at price 0`);
          return { itemId: l.itemId, quantity: l.qty, unitPrice, imeis: l.imeis, note: l.note };
        });
        const discount = minor(args.discount ?? 0);
        const taxable = lines.reduce((sum, l) => sum + BigInt(l.quantity) * l.unitPrice, 0n) - discount;
        if (taxable < 0n) throw new McpToolError("Discount exceeds the sale total");
        // The payment modes are worked against the bill the customer actually pays,
        // tax included, so the tax is figured here the same way createSale will.
        const taxSettings = await loadTaxSettings(tx, ctx.businessId);
        const applyTax = args.apply_tax ?? taxSettings.enabled;
        if (applyTax && !taxSettings.enabled) {
          throw new McpToolError("apply_tax is true but tax is not enabled in Settings (အခွန် မဖွင့်ရသေးပါ)");
        }
        const total = applyTax ? computeTax(taxable, taxSettings).total : taxable;
        let paidAmount: bigint;
        if (mode === "cash") {
          if (args.payment?.paidAmount !== undefined && minor(args.payment.paidAmount) !== total) {
            throw new McpToolError("cash mode pays the full total; use partial mode for a part payment");
          }
          paidAmount = total;
        } else if (mode === "credit") {
          if (!args.customerId) throw new McpToolError("customerId is required for a credit sale");
          if (args.payment?.paidAmount) throw new McpToolError("credit mode takes no payment now; use partial mode");
          paidAmount = 0n;
        } else {
          if (args.payment?.paidAmount === undefined) throw new McpToolError("payment.paidAmount is required in partial mode");
          if (!args.customerId && minor(args.payment.paidAmount) < total) {
            throw new McpToolError("customerId is required when part of the sale is left on credit");
          }
          paidAmount = minor(args.payment.paidAmount);
        }
        const wallet = paidAmount > 0n
          ? await pickWallet(ctx, tx, { walletId: args.payment?.walletId, branchId })
          : undefined;
        const sale = await createSale(tx, {
          businessId: ctx.businessId, branchId, userId,
          date: args.date ?? todayBusinessDate(), customerId: args.customerId,
          lines, discount, paidAmount, walletId: wallet?.id, applyTax: args.apply_tax,
          clientRef: args.clientRef, dueDate: args.dueDate,
          reference: args.reference?.trim() || undefined, notes: args.notes?.trim() || undefined,
        });
        await auditMcp(tx, ctx, "create_sale", {
          branchId, resourceType: "Sale", resourceId: sale.id,
          after: {
            txnNo: sale.txnNo, clientRef: args.clientRef, mode,
            total: out(sale.total), paidAmount: out(sale.paidAmount),
            taxAmount: out(sale.taxAmount), taxRate: sale.taxRate, taxName: sale.taxName, taxMode: sale.taxMode,
            lines: lines.length, customerId: args.customerId ?? null,
            payloadHash: payloadHash(args),
          },
        });
        return {
          ...saleOut(sale), idempotent: false,
          soldItems: sale.soldItems,
          ...(warnings.length ? { warnings } : {}),
        };
      });
    } catch (e) {
      // Lost a race on the (businessId, clientRef) unique key: return the winner.
      if (e && typeof e === "object" && (e as { code?: string }).code === "P2002") {
        const winner = await prisma.sale.findFirst({
          where: { businessId: ctx.businessId, clientRef: args.clientRef },
        });
        if (winner) {
          await assertSalePayload(prisma, ctx, args);
          return { ...saleOut(winner), idempotent: true };
        }
      }
      throw e;
    }
  },
});

const cancelSale = define({
  name: "cancel_sale",
  title: "Cancel sale",
  description: "DESTRUCTIVE (confirm:true or a preview confirmToken required for every token, admin included; preview:true writes nothing and returns a confirmToken): cancel a sale, reversing its stock and wallet movements. Fails if credit payments were already collected on it. A reason is required. Pass clientRef to make a retry safe.",
  scope: "sale",
  destructive: true,
  inputSchema: jObj({
    saleId: jStr(), id: jStr("Alias of saleId"), reason: jStr("Why the sale is being cancelled (required)"),
    confirm: jConfirm, preview: jPreview, confirmToken: jConfirmToken, clientRef: jClientRef,
  }, ["reason"]),
  schema: z.strictObject({
    saleId: idArg.optional(), id: idArg.optional(), reason: text(300).min(1), confirm: confirmArg,
    preview: previewArg, confirmToken: confirmTokenArg, clientRef: clientRefArg,
  }).refine((a) => Boolean(a.saleId ?? a.id), "saleId is required"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const saleId = (args.saleId ?? args.id)!;
    return idempotentTx(ctx, "cancel_sale", args.clientRef, args, async (tx) => {
      const sale = await tx.sale.findFirst({
        where: { id: saleId, businessId: ctx.businessId },
        select: { id: true, txnNo: true, branchId: true, total: true, status: true },
      });
      if (!sale) throw new McpToolError("Sale not found in this business");
      assertBranchInScope(ctx, sale.branchId, "Sale");
      await cancelSaleOrPurchase(tx, "sale", {
        id: sale.id, reason: args.reason.trim(), userId, businessId: ctx.businessId,
      });
      const result = { id: sale.id, txnNo: sale.txnNo, branchId: sale.branchId, total: out(sale.total), status: "CANCELLED" };
      await idemRecord(tx, ctx, "cancel_sale", args.clientRef, sale.id);
      await auditMcp(tx, ctx, "cancel_sale", {
        branchId: sale.branchId, resourceType: "Sale", resourceId: sale.id, reason: args.reason.trim(),
        after: { txnNo: sale.txnNo, total: out(sale.total), status: "CANCELLED", ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

const collectCredit = define({
  name: "collect_credit",
  title: "Collect credit payment",
  description: "Collect money a customer owes into a wallet. Identify the debt by receivableId, by saleId (its linked credit), or by customerId (applied to their oldest open credits first, splitting across them if needed). Amount in currency units. Pass clientRef to make a retry safe (same clientRef returns the original collection, idempotent:true).",
  scope: "sale",
  inputSchema: jObj({
    receivableId: jStr(), saleId: jStr(), customerId: jStr(),
    amount: jPosMoney(), walletId: jStr(),
    date: jDate("YYYY-MM-DD, defaults to today"), notes: jStr(), clientRef: jClientRef,
  }, ["amount"]),
  schema: z.strictObject({
    receivableId: idArg.optional(), saleId: idArg.optional(), customerId: idArg.optional(),
    amount: posMoney, walletId: idArg.optional(), date: dateArg.optional(), notes: text(500).optional(),
    clientRef: clientRefArg,
  }).refine((a) => [a.receivableId, a.saleId, a.customerId].filter(Boolean).length === 1,
    "Pass exactly one of receivableId, saleId, customerId"),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const amount = minor(args.amount);
    const date = args.date ?? todayBusinessDate();
    return idempotentTx(ctx, "collect_credit", args.clientRef, args, async (tx) => {
      let receivables: { id: string; txnNo: string; branchId: string; customerId: string; remainingAmount: bigint }[];
      if (args.receivableId || args.saleId) {
        let receivableId = args.receivableId;
        if (args.saleId) {
          const sale = await tx.sale.findFirst({
            where: { id: args.saleId, businessId: ctx.businessId },
            select: { receivableId: true, txnNo: true, branchId: true },
          });
          if (!sale) throw new McpToolError("Sale not found in this business");
          assertBranchInScope(ctx, sale.branchId, "Sale");
          if (!sale.receivableId) throw new McpToolError(`Sale ${sale.txnNo} has no credit attached (it was paid in full)`);
          receivableId = sale.receivableId;
        }
        const rec = await tx.receivable.findFirst({
          where: { id: receivableId!, businessId: ctx.businessId, deletedAt: null },
          select: { id: true, txnNo: true, branchId: true, customerId: true, remainingAmount: true },
        });
        if (!rec) throw new McpToolError("Receivable not found in this business");
        receivables = [rec];
      } else {
        const customer = await requireContact(tx, ctx.businessId, args.customerId!, "Customer");
        receivables = await tx.receivable.findMany({
          where: {
            businessId: ctx.businessId, customerId: customer.id, deletedAt: null,
            status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] }, remainingAmount: { gt: 0n },
            ...(ctx.branchIds.length ? { branchId: { in: ctx.branchIds } } : {}),
          },
          orderBy: [{ creditDate: "asc" }, { createdAt: "asc" }],
          select: { id: true, txnNo: true, branchId: true, customerId: true, remainingAmount: true },
        });
        if (receivables.length === 0) throw new McpToolError(`${customer.name} has no open credit in this token's scope`);
        const owed = receivables.reduce((sum, r) => sum + r.remainingAmount, 0n);
        if (amount > owed) {
          throw new McpToolError(`Collection ${args.amount} exceeds ${customer.name}'s open credit ${out(owed)}`);
        }
      }
      for (const rec of receivables) assertBranchInScope(ctx, rec.branchId, "Receivable");
      const wallet = await pickWallet(ctx, tx, { walletId: args.walletId, branchId: receivables[0].branchId });
      let left = amount;
      const payments: { receivableId: string; txnNo: string; amount: number; remainingAfter: number; paymentId: string }[] = [];
      for (const rec of receivables) {
        if (left <= 0n) break;
        const take = left < rec.remainingAmount ? left : rec.remainingAmount;
        const payment = await collectReceivable(tx, {
          receivableId: rec.id, amount: take, walletId: wallet.id, date,
          notes: args.notes?.trim() || undefined, userId, businessId: ctx.businessId,
        });
        payments.push({
          receivableId: rec.id, txnNo: rec.txnNo, amount: out(take),
          remainingAfter: out(rec.remainingAmount - take), paymentId: payment.id,
        });
        left -= take;
      }
      if (left > 0n) throw new McpToolError("Collection amount exceeds the remaining balance");
      const result = {
        amount: args.amount, walletId: wallet.id, wallet: wallet.name, date,
        customerId: receivables[0].customerId, payments,
      };
      await idemRecord(tx, ctx, "collect_credit", args.clientRef, receivables[0].id);
      await auditMcp(tx, ctx, "collect_credit", {
        branchId: receivables[0].branchId, resourceType: "Receivable", resourceId: receivables[0].id,
        after: { amount: args.amount, wallet: wallet.name, payments, ...idemAfter(args.clientRef, result, args) },
      });
      return idemReturn(args.clientRef, result);
    });
  },
});

// ---------------------------------------------------------------------------
// Import tools (CSV text in, per-row report out; dry_run defaults to TRUE —
// a real import requires dry_run:false explicitly)
// ---------------------------------------------------------------------------

const MAX_IMPORT_ROWS = 1000;
const MAX_IMPORT_CSV_CHARS = 2_000_000;

const importItemsCsv = define({
  name: "import_items_csv",
  title: "Import items from CSV",
  description: "Import items from CSV (header row; name required, category/cost/price/barcode/sku/stock/min stock/unit/expiry; Myanmar headers work). Matches by SKU/barcode/name and updates; stock is SET. dry_run defaults TRUE; dry_run:false imports. Max 1000 rows, csv at most 2,000,000 characters. clientRef dedupes a real import. See guide.",
  scope: "import",
  inputSchema: jObj({
    csv: { type: "string", maxLength: MAX_IMPORT_CSV_CHARS, description: "CSV text including the header row (max 2,000,000 characters, about 2 MB; at most 1000 rows processed)" },
    dry_run: jBool("Default TRUE = report only, write nothing; pass false explicitly to really import"),
    branchId: jStr("Branch the stock counts belong to"),
    clientRef: jClientRef,
  }, ["csv"]),
  schema: z.strictObject({
    csv: z.string().min(1).max(MAX_IMPORT_CSV_CHARS),
    dry_run: z.boolean().optional(), branchId: idArg.optional(), clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    const userId = await actorId(ctx);
    const dryRun = args.dry_run ?? true;
    // clientRef dedupes a real import only; a dry run writes nothing.
    if (!dryRun) {
      const replay = await idemReplay(prisma, ctx, "import_items_csv", args.clientRef, args);
      if (replay) return replay;
    }
    const branchId = await requireBranchId(ctx, args.branchId);
    const { products, rejected, unknownColumns } = parseProductCsv(args.csv);
    const totalRows = products.length + rejected.length;
    const batch = products.slice(0, MAX_IMPORT_ROWS);
    const truncated = totalRows > MAX_IMPORT_ROWS;

    const existing = await prisma.item.findMany({
      where: { businessId: ctx.businessId, deletedAt: null },
      select: { id: true, name: true, sku: true, barcode: true, trackStock: true, trackSerial: true },
    });
    type Known = { id: string; name: string; sku: string; barcode: string | null; trackStock: boolean; trackSerial: boolean };
    const bySku = new Map<string, Known>(existing.map((i) => [i.sku.toLowerCase(), i]));
    const byBarcode = new Map<string, Known>(
      existing.filter((i) => i.barcode).map((i) => [i.barcode!.toLowerCase(), i]));
    const byName = new Map<string, Known>(existing.map((i) => [i.name.trim().toLowerCase(), i]));
    const match = (p: (typeof batch)[number]): Known | null =>
      (p.sku ? bySku.get(p.sku.toLowerCase()) : undefined)
      ?? (p.barcode ? byBarcode.get(p.barcode.toLowerCase()) : undefined)
      ?? byName.get(p.name.trim().toLowerCase()) ?? null;
    const remember = (item: Known) => {
      bySku.set(item.sku.toLowerCase(), item);
      if (item.barcode) byBarcode.set(item.barcode.toLowerCase(), item);
      byName.set(item.name.trim().toLowerCase(), item);
    };

    const results: Record<string, unknown>[] = rejected.map((r) => ({
      row: r.row, action: "rejected", error: r.reason,
    }));
    let created = 0, updated = 0, failed = rejected.length;

    for (const p of batch) {
      const found = match(p);
      if (dryRun) {
        const action = found ? "would_update" : "would_create";
        if (found) updated++; else created++;
        results.push({
          row: p.row, name: p.name, action,
          ...(found ? { itemId: found.id, sku: found.sku } : { sku: p.sku || "(generated)" }),
          ...(p.quantity !== null ? { stockSetTo: p.quantity } : {}),
          ...(p.unit ? { unit: p.unit } : {}),
        });
        if (!found) remember({
          id: `dry:${p.row}`, name: p.name, sku: p.sku || `dry-${p.row}`,
          barcode: p.barcode || null, trackStock: true, trackSerial: false,
        });
        continue;
      }
      try {
        const result = await prisma.$transaction(async (tx) => {
          const categoryPath = [p.category, p.subCategory].filter((s) => s.trim()).join(" › ");
          const categoryId = categoryPath
            ? await resolveCategory(tx, ctx.businessId, categoryPath) : undefined;
          // Unit column (unit/uom/ယူနစ်): saved like the app import — matched
          // case-insensitively, created if new; empty keeps an existing item's unit.
          const unit = p.unit ? await resolveUnit(tx, ctx.businessId, p.unit) : undefined;
          if (found && !found.id.startsWith("dry:")) {
            if (p.barcode && p.barcode.toLowerCase() !== (found.barcode ?? "").toLowerCase()) {
              await assertBarcodeFree(tx, { businessId: ctx.businessId, code: p.barcode, itemId: found.id });
            }
            const item = await tx.item.update({
              where: { id: found.id },
              data: {
                ...(p.given.costPrice ? { costPrice: toMinor(p.costPrice) } : {}),
                ...(p.given.sellingPrice ? { sellingPrice: toMinor(p.sellingPrice) } : {}),
                ...(p.given.minStock ? { minStock: p.minStock } : {}),
                ...(p.barcode ? { barcode: p.barcode } : {}),
                ...(categoryId ? { categoryId } : {}),
                ...(unit ? { unitId: unit.id } : {}),
                ...(p.expiresAt ? { expiresAt: new Date(`${p.expiresAt}T00:00:00Z`) } : {}),
              },
            });
            let stock: number | undefined;
            if (p.quantity !== null) {
              if (!found.trackStock) throw new McpToolError(`${found.name} has unlimited quantity; remove its stock count`);
              if (found.trackSerial) throw new McpToolError(`${found.name} is IMEI-tracked; its stock cannot be set by CSV`);
              const level = await tx.stockLevel.findUnique({
                where: { itemId_branchId: { itemId: found.id, branchId } }, select: { quantity: true },
              });
              const now = level?.quantity ?? 0;
              stock = p.quantity;
              if (p.quantity !== now) {
                await moveStock(tx, {
                  businessId: ctx.businessId, itemId: found.id, branchId, type: "IMPORT",
                  quantity: p.quantity - now, notes: `CSV import (MCP): stock set to ${p.quantity}`,
                  createdById: userId, allowNegative: true,
                });
              }
            }
            await auditMcp(tx, ctx, "import_items_csv", {
              branchId, resourceType: "Item", resourceId: item.id,
              after: { row: p.row, action: "update", name: item.name, sku: item.sku, unit: unit?.name ?? null, stockSetTo: p.quantity },
            });
            return { action: "updated", item, stock, unit: unit?.name };
          }
          const sku = p.sku || await generateSku(p.name, async (candidate) =>
            Boolean(await tx.item.findUnique({
              where: { businessId_sku: { businessId: ctx.businessId, sku: candidate } }, select: { id: true },
            })));
          if (p.sku && await tx.item.findUnique({
            where: { businessId_sku: { businessId: ctx.businessId, sku } }, select: { id: true },
          })) throw new McpToolError(`SKU ${sku} already exists`);
          if (p.barcode) await assertBarcodeFree(tx, { businessId: ctx.businessId, code: p.barcode });
          // New item with no unit in the file gets the shop's "pcs", like the app import.
          const newUnit = unit ?? await tx.unit.findFirst({
            where: { businessId: ctx.businessId, active: true, name: { equals: "pcs", mode: "insensitive" } },
            select: { id: true, name: true },
          }) ?? undefined;
          const item = await tx.item.create({
            data: {
              businessId: ctx.businessId, name: p.name, sku,
              barcode: p.barcode || null, categoryId, unitId: newUnit?.id ?? null,
              costPrice: toMinor(p.costPrice), sellingPrice: toMinor(p.sellingPrice),
              minStock: p.minStock,
              ...(p.expiresAt ? { expiresAt: new Date(`${p.expiresAt}T00:00:00Z`) } : {}),
            },
          });
          let stock = 0;
          if (p.quantity) {
            const moved = await moveStock(tx, {
              businessId: ctx.businessId, itemId: item.id, branchId, type: "IMPORT",
              quantity: p.quantity, notes: "CSV import (MCP): opening stock", createdById: userId,
            });
            stock = moved.qtyAfter;
          } else {
            await tx.stockLevel.create({ data: { itemId: item.id, branchId, quantity: 0 } });
          }
          await auditMcp(tx, ctx, "import_items_csv", {
            branchId, resourceType: "Item", resourceId: item.id,
            after: { row: p.row, action: "create", name: item.name, sku: item.sku, unit: newUnit?.name ?? null, stock },
          });
          return { action: "created", item, stock, unit: newUnit?.name };
        });
        if (result.action === "created") created++; else updated++;
        remember({
          id: result.item.id, name: result.item.name, sku: result.item.sku,
          barcode: result.item.barcode, trackStock: result.item.trackStock, trackSerial: result.item.trackSerial,
        });
        results.push({
          row: p.row, name: p.name, action: result.action,
          itemId: result.item.id, sku: result.item.sku,
          ...(result.stock !== undefined ? { stock: result.stock } : {}),
          ...(result.unit ? { unit: result.unit } : {}),
        });
      } catch (e) {
        failed++;
        results.push({
          row: p.row, name: p.name, action: "rejected",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    results.sort((a, b) => Number(a.row) - Number(b.row));
    const result: Record<string, unknown> = {
      dry_run: dryRun, branchId, totalRows, processed: batch.length + rejected.length,
      created, updated, failed, truncated,
      ...(truncated ? { note: `Only the first ${MAX_IMPORT_ROWS} item rows were processed; split the file and import the rest` } : {}),
      ...(unknownColumns.length ? { unknownColumns } : {}),
      results,
    };
    if (dryRun || !args.clientRef) return result;
    // Rows commit one by one, so the claim lands after the import; the
    // stored replay is the summary (per-row results are not kept).
    const summary: Record<string, unknown> = { ...result };
    delete summary.results;
    return idemClaimAfter(ctx, "import_items_csv", args.clientRef, args,
      `import_items_csv:${args.clientRef}`, result,
      { branchId, resourceType: "Import" },
      { ...summary, note: "Original import already ran with this clientRef; per-row results are not stored, so this is its summary" });
  },
});

const importCustomersCsv = define({
  name: "import_customers_csv",
  title: "Import customers from CSV",
  description: "Import customers/suppliers from CSV (name required; phone/address/telegram/notes/type/credit limit). Matches by phone, then name+type; updates filled fields. dry_run defaults TRUE; dry_run:false imports. Max 1000 rows, csv at most 2,000,000 characters. clientRef dedupes a real import. See guide.",
  scope: "import",
  inputSchema: jObj({
    csv: { type: "string", maxLength: MAX_IMPORT_CSV_CHARS, description: "CSV text including the header row (max 2,000,000 characters, about 2 MB; at most 1000 rows processed)" },
    dry_run: jBool("Default TRUE = report only, write nothing; pass false explicitly to really import"),
    branchId: jStr("Branch new contacts belong to, if any"),
    clientRef: jClientRef,
  }, ["csv"]),
  schema: z.strictObject({
    csv: z.string().min(1).max(MAX_IMPORT_CSV_CHARS),
    dry_run: z.boolean().optional(), branchId: idArg.optional(), clientRef: clientRefArg,
  }),
  run: async (ctx, args) => {
    await actorId(ctx);
    const dryRun = args.dry_run ?? true;
    if (!dryRun) {
      const replay = await idemReplay(prisma, ctx, "import_customers_csv", args.clientRef, args);
      if (replay) return replay;
    }
    const branchId = args.branchId ? await requireBranchId(ctx, args.branchId) : resolveBranchId(ctx, undefined);
    const { contacts, rejected, unknownColumns } = parseContactCsv(args.csv, "CUSTOMER");
    const totalRows = contacts.length + rejected.length;
    const batch = contacts.slice(0, MAX_IMPORT_ROWS);
    const truncated = totalRows > MAX_IMPORT_ROWS;
    const currency = await businessCurrency(ctx.businessId);

    const existing = await prisma.contact.findMany({
      where: { businessId: ctx.businessId, deletedAt: null },
      select: { id: true, name: true, phone: true, type: true },
    });
    type Known = { id: string; name: string; phone: string | null; type: string };
    const digits = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "");
    const byPhone = new Map<string, Known>(
      existing.filter((c) => digits(c.phone)).map((c) => [digits(c.phone), c]));
    const byNameType = new Map<string, Known>(
      existing.map((c) => [`${c.type}:${c.name.trim().toLowerCase()}`, c]));
    const match = (c: (typeof batch)[number]): Known | null =>
      (digits(c.phone) ? byPhone.get(digits(c.phone)) : undefined)
      ?? byNameType.get(`${c.type}:${c.name.trim().toLowerCase()}`) ?? null;
    const remember = (c: Known) => {
      if (digits(c.phone)) byPhone.set(digits(c.phone), c);
      byNameType.set(`${c.type}:${c.name.trim().toLowerCase()}`, c);
    };

    const results: Record<string, unknown>[] = rejected.map((r) => ({
      row: r.row, action: "rejected", error: r.reason,
    }));
    let created = 0, updated = 0, failed = rejected.length;

    for (const c of batch) {
      const found = match(c);
      if (dryRun) {
        if (found) updated++; else created++;
        results.push({
          row: c.row, name: c.name, type: c.type,
          action: found ? "would_update" : "would_create",
          ...(found ? { contactId: found.id } : {}),
        });
        if (!found) remember({ id: `dry:${c.row}`, name: c.name, phone: c.phone || null, type: c.type });
        continue;
      }
      try {
        const result = await prisma.$transaction(async (tx) => {
          if (found && !found.id.startsWith("dry:")) {
            const contact = await tx.contact.update({
              where: { id: found.id },
              data: {
                ...(c.phone ? { phone: c.phone } : {}),
                ...(c.address ? { address: c.address } : {}),
                ...(c.telegram ? { telegram: c.telegram } : {}),
                ...(c.notes ? { notes: c.notes } : {}),
                ...(c.creditLimit ? { creditLimit: toMinor(c.creditLimit) } : {}),
              },
            });
            await auditMcp(tx, ctx, "import_customers_csv", {
              branchId: contact.branchId, resourceType: "Contact", resourceId: contact.id,
              after: { row: c.row, action: "update", name: contact.name, type: contact.type },
            });
            return { action: "updated", contact };
          }
          const contact = await tx.contact.create({
            data: {
              businessId: ctx.businessId, branchId, name: c.name, type: c.type,
              phone: c.phone || null, address: c.address || null,
              telegram: c.telegram || null, notes: c.notes || null,
              creditLimit: c.creditLimit ? toMinor(c.creditLimit) : 0n, currency,
            },
          });
          await auditMcp(tx, ctx, "import_customers_csv", {
            branchId, resourceType: "Contact", resourceId: contact.id,
            after: { row: c.row, action: "create", name: contact.name, type: contact.type },
          });
          return { action: "created", contact };
        });
        if (result.action === "created") created++; else updated++;
        remember({ id: result.contact.id, name: result.contact.name, phone: result.contact.phone, type: result.contact.type });
        results.push({
          row: c.row, name: c.name, type: c.type, action: result.action, contactId: result.contact.id,
        });
      } catch (e) {
        failed++;
        results.push({
          row: c.row, name: c.name, action: "rejected",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    results.sort((a, b) => Number(a.row) - Number(b.row));
    const result: Record<string, unknown> = {
      dry_run: dryRun, branchId: branchId ?? null, totalRows,
      processed: batch.length + rejected.length, created, updated, failed, truncated,
      ...(truncated ? { note: `Only the first ${MAX_IMPORT_ROWS} contact rows were processed; split the file and import the rest` } : {}),
      ...(unknownColumns.length ? { unknownColumns } : {}),
      results,
    };
    if (dryRun || !args.clientRef) return result;
    const summary: Record<string, unknown> = { ...result };
    delete summary.results;
    return idemClaimAfter(ctx, "import_customers_csv", args.clientRef, args,
      `import_customers_csv:${args.clientRef}`, result,
      { branchId, resourceType: "Import" },
      { ...summary, note: "Original import already ran with this clientRef; per-row results are not stored, so this is its summary" });
  },
});

// ---------------------------------------------------------------------------
// Export tools (CSV text out, capped at MAX_EXPORT_ROWS data rows)
// ---------------------------------------------------------------------------

async function finishExport(
  ctx: McpContext, tool: string, filename: string,
  header: string[], rows: (string | number | null)[][], truncated: boolean,
  branchId?: string | null,
) {
  const auditWarning = await auditBestEffort(ctx, tool, {
    branchId, resourceType: "Export",
    after: { filename, rows: rows.length, truncated },
  });
  return {
    filename, rows: rows.length, truncated,
    csv: rowsToCsv([header, ...rows]),
    ...(auditWarning ? { auditWarning } : {}),
  };
}

function dateRange(args: { from?: string; to?: string }): { from: string; to: string } {
  const to = args.to ?? todayBusinessDate();
  const from = args.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (from > to) throw new McpToolError("from must not be after to");
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 1096) {
    throw new McpToolError("Date range too large (max about 3 years); export in smaller ranges");
  }
  return { from, to };
}

const exportItemsCsv = define({
  name: "export_items_csv",
  title: "Export items CSV",
  description: `Export items as CSV (unit column round-trips through import). Stock across token branches or branchId. Money in currency units. Capped at ${MAX_EXPORT_ROWS} rows; truncated flags more.`,
  scope: "export",
  inputSchema: jObj({
    branchId: jStr("Branch whose stock to report"),
    include_inactive: jBool("Include deactivated items (default false)"),
    includeInactive: jBool("Legacy alias of include_inactive, honoured when passed explicitly"),
  }),
  schema: z.strictObject({
    branchId: idArg.optional(),
    include_inactive: z.boolean().optional(), includeInactive: z.boolean().optional(),
  }),
  run: async (ctx, args) => {
    const filter = await branchFilter(ctx, args.branchId);
    const includeInactive = args.include_inactive ?? args.includeInactive ?? false;
    const items = await prisma.item.findMany({
      where: {
        businessId: ctx.businessId, deletedAt: null,
        ...(includeInactive ? {} : { active: true }),
      },
      include: {
        category: { select: { name: true } },
        unit: { select: { name: true } },
        stockLevels: { where: filter, select: { quantity: true } },
      },
      orderBy: [{ name: "asc" }, { sku: "asc" }],
      take: MAX_EXPORT_ROWS + 1,
    });
    const truncated = items.length > MAX_EXPORT_ROWS;
    const rows = items.slice(0, MAX_EXPORT_ROWS).map((i) => [
      i.id, i.name, i.category?.name ?? "", i.unit?.name ?? "", i.sku, i.barcode ?? "",
      out(i.costPrice), out(i.sellingPrice),
      i.trackStock ? i.stockLevels.reduce((sum, l) => sum + l.quantity, 0) : "",
      i.active ? "yes" : "no",
    ]);
    return finishExport(ctx, "export_items_csv", "items.csv",
      ["id", "name", "category", "unit", "sku", "barcode", "cost", "price", "stock", "active"],
      rows, truncated, args.branchId);
  },
});

const exportSalesCsv = define({
  name: "export_sales_csv",
  title: "Export sales CSV",
  description: `Export sales in a date range as CSV (date, txn_no, branch, customer, status, payment_status, subtotal, discount, tax_amount, tax_rate, tax_name, tax_mode, total, paid, unpaid, profit). Defaults to the last 30 days. Money in currency units. Capped at ${MAX_EXPORT_ROWS} rows.`,
  scope: "export",
  inputSchema: jObj({
    from: jDate("YYYY-MM-DD"), to: jDate("YYYY-MM-DD"), branchId: jStr(),
  }),
  schema: z.strictObject({ from: dateArg.optional(), to: dateArg.optional(), branchId: idArg.optional() }),
  run: async (ctx, args) => {
    const { from, to } = dateRange(args);
    const filter = await branchFilter(ctx, args.branchId);
    const sales = await prisma.sale.findMany({
      where: { businessId: ctx.businessId, deletedAt: null, date: { gte: from, lte: to }, ...filter },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      take: MAX_EXPORT_ROWS + 1,
    });
    const truncated = sales.length > MAX_EXPORT_ROWS;
    const page = sales.slice(0, MAX_EXPORT_ROWS);
    const [branches, customers] = await Promise.all([
      prisma.branch.findMany({ where: { businessId: ctx.businessId }, select: { id: true, name: true } }),
      prisma.contact.findMany({
        where: { businessId: ctx.businessId, id: { in: page.flatMap((s) => s.customerId ? [s.customerId] : []) } },
        select: { id: true, name: true },
      }),
    ]);
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const customerName = new Map(customers.map((c) => [c.id, c.name]));
    const rows = page.map((s) => [
      s.date, s.txnNo, s.id, branchName.get(s.branchId) ?? s.branchId,
      s.customerId ? customerName.get(s.customerId) ?? s.customerId : "",
      s.status, s.paymentStatus, out(s.subtotal), out(s.discount),
      out(s.taxAmount), s.taxRate, s.taxName ?? "", s.taxMode ?? "", out(s.total),
      out(s.paidAmount), out(s.total - s.paidAmount), out(s.profit), s.clientRef ?? "",
    ]);
    return finishExport(ctx, "export_sales_csv", `sales-${from}-to-${to}.csv`,
      ["date", "txn_no", "id", "branch", "customer", "status", "payment_status",
        "subtotal", "discount", "tax_amount", "tax_rate", "tax_name", "tax_mode", "total", "paid", "unpaid", "profit", "client_ref"],
      rows, truncated, args.branchId);
  },
});

const exportCustomersCsv = define({
  name: "export_customers_csv",
  title: "Export customers CSV",
  description: `Export contacts as CSV (id, name, phone, address, telegram, type, credit_limit, notes, active). Defaults to customers; pass type SUPPLIER etc. or ALL. Capped at ${MAX_EXPORT_ROWS} rows.`,
  scope: "export",
  inputSchema: jObj({
    type: { type: "string", enum: ["CUSTOMER", "SUPPLIER", "AGENT", "CREDITOR", "DEBTOR", "OTHER", "ALL"] },
  }),
  schema: z.strictObject({
    type: z.enum(["CUSTOMER", "SUPPLIER", "AGENT", "CREDITOR", "DEBTOR", "OTHER", "ALL"]).optional(),
  }),
  run: async (ctx, args) => {
    const type = args.type ?? "CUSTOMER";
    const contacts = await prisma.contact.findMany({
      where: {
        businessId: ctx.businessId, deletedAt: null,
        ...(type !== "ALL" ? { type } : {}),
        ...(ctx.branchIds.length ? { OR: [{ branchId: { in: ctx.branchIds } }, { branchId: null }] } : {}),
      },
      orderBy: [{ name: "asc" }],
      take: MAX_EXPORT_ROWS + 1,
    });
    const truncated = contacts.length > MAX_EXPORT_ROWS;
    const rows = contacts.slice(0, MAX_EXPORT_ROWS).map((c) => [
      c.id, c.name, c.phone ?? "", c.address ?? "", c.telegram ?? "", c.type,
      out(c.creditLimit), c.notes ?? "", c.active ? "yes" : "no",
    ]);
    return finishExport(ctx, "export_customers_csv", "customers.csv",
      ["id", "name", "phone", "address", "telegram", "type", "credit_limit", "notes", "active"],
      rows, truncated);
  },
});

const exportStockCsv = define({
  name: "export_stock_csv",
  title: "Export stock CSV",
  description: `Export stock levels as CSV, one row per item per branch (item, sku, barcode, category, branch, quantity, cost, price, stock_value at cost). Money in currency units. Capped at ${MAX_EXPORT_ROWS} rows.`,
  scope: "export",
  inputSchema: jObj({ branchId: jStr() }),
  schema: z.strictObject({ branchId: idArg.optional() }),
  run: async (ctx, args) => {
    const filter = await branchFilter(ctx, args.branchId);
    const levels = await prisma.stockLevel.findMany({
      where: { ...filter, item: { businessId: ctx.businessId, deletedAt: null } },
      include: { item: { include: { category: { select: { name: true } } } } },
      orderBy: [{ branchId: "asc" }, { item: { name: "asc" } }],
      take: MAX_EXPORT_ROWS + 1,
    });
    const truncated = levels.length > MAX_EXPORT_ROWS;
    const page = levels.slice(0, MAX_EXPORT_ROWS);
    const branches = await prisma.branch.findMany({
      where: { businessId: ctx.businessId }, select: { id: true, name: true },
    });
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const rows = page.map((l) => [
      l.itemId, l.item.name, l.item.sku, l.item.barcode ?? "", l.item.category?.name ?? "",
      branchName.get(l.branchId) ?? l.branchId, l.quantity,
      out(l.item.costPrice), out(l.item.sellingPrice),
      out(BigInt(l.quantity) * l.item.costPrice),
    ]);
    return finishExport(ctx, "export_stock_csv", "stock.csv",
      ["item_id", "item", "sku", "barcode", "category", "branch", "quantity", "cost", "price", "stock_value"],
      rows, truncated, args.branchId);
  },
});

const exportReportCsv = define({
  name: "export_report_csv",
  title: "Export report CSV",
  description: "Export the shop report summary for a date range as CSV: one row per day (per month for long ranges) plus a TOTAL row, with sales, service, top-up, other income, expenses, salary, cash in/out, gross and net profit. Same figures as the Reports page. Defaults to the last 30 days. Money in currency units.",
  scope: "export",
  inputSchema: jObj({
    from: jDate("YYYY-MM-DD"), to: jDate("YYYY-MM-DD"), branchId: jStr(),
  }),
  schema: z.strictObject({ from: dateArg.optional(), to: dateArg.optional(), branchId: idArg.optional() }),
  run: async (ctx, args) => {
    const { from, to } = dateRange(args);
    let branchIds: string[] | undefined;
    if (args.branchId) {
      const resolved = resolveBranchId(ctx, args.branchId)!;
      const branch = await prisma.branch.findFirst({
        where: { id: resolved, businessId: ctx.businessId }, select: { id: true },
      });
      if (!branch) throw new McpToolError("Branch not found in this business");
      branchIds = [resolved];
    } else if (ctx.branchIds.length) {
      branchIds = ctx.branchIds;
    }
    const report = await buildReport(ctx.businessId, from, to, branchIds);
    const rowOf = (label: string, r: (typeof report.rows)[number]) => [
      label, out(r.sales), out(r.salesCost), out(r.service), out(r.topup), out(r.topupMargin),
      out(r.otherIncome), out(r.expense), out(r.salary), out(r.cashIn), out(r.cashOut),
      out(r.totalIncome), out(r.grossProfit), out(r.netProfit), out(r.netCash),
    ];
    const rows = [
      ...report.rows.map((r) => rowOf(r.period, r)),
      rowOf("TOTAL", report.totals),
    ];
    return finishExport(ctx, "export_report_csv", `report-${from}-to-${to}.csv`,
      ["period", "sales", "sales_cost", "service", "topup", "topup_margin", "other_income",
        "expense", "salary", "cash_in", "cash_out", "total_income", "gross_profit", "net_profit", "net_cash"],
      rows.slice(0, MAX_EXPORT_ROWS), rows.length > MAX_EXPORT_ROWS, args.branchId);
  },
});

// ---------------------------------------------------------------------------

export const writeTools: McpToolDef[] = [
  // write
  createItem, updateItem, uploadItemImage, deleteItemImage, setItemOnlineVisibility, adjustStock,
  createCredit, createPayableTool,
  contactCreateTool("create_customer", "CUSTOMER"), contactUpdateTool("update_customer", "Customer"),
  contactCreateTool("create_supplier", "SUPPLIER"), contactUpdateTool("update_supplier", "Supplier"),
  incomeExpenseTool("record_expense", "EXPENSE"), incomeExpenseTool("record_income", "INCOME"),
  createRepair, updateRepairStatusTool, payRepair, partnerJobUpdate,
  walletTransfer, walletAdjust, billerTopup, purchaseCreate, linkPurchaseExpense, paySupplier,
  // sale
  createSaleTool, cancelSale, collectCredit,
  // import
  importItemsCsv, importCustomersCsv,
  // export
  exportItemsCsv, exportSalesCsv, exportCustomersCsv, exportStockCsv, exportReportCsv,
];
