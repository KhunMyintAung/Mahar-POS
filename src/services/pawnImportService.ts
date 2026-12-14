import { createHash } from "node:crypto";
import { ApiError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { canAccessBranch, type AuthUser } from "@/lib/auth";
import type { Currency } from "@/lib/currency";
import { todayBusinessDate } from "@/lib/dates";
import { parsePawnOpenings, type PawnImportError } from "@/lib/pawnImport";
import type { PawnTerms } from "@/lib/pawnTerms";
import { prisma } from "@/lib/prisma";

export interface PawnImportPreview {
  key: string;
  rows: {
    row: number; txnNo: string; itemName: string; customerName: string; dueDate: string;
    marketValue: string; principal: string; monthlyRateBps: number; duplicate: boolean;
  }[];
  errors: PawnImportError[];
  ready: number;
  skipped: number;
  imported: number;
}

type ImportInput = { csv: string; branchId: string; currency: Currency; previewKey?: string };

export async function importPawnOpenings(user: AuthUser, input: ImportInput, terms: PawnTerms) {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can import pawn balances");
  if (!canAccessBranch(user, input.branchId)) throw new ApiError(403, "No access to this branch");
  const today = todayBusinessDate();
  const { rows, errors } = parsePawnOpenings(input.csv, terms, today);
  const key = createHash("sha256").update(JSON.stringify([user.businessId, input.csv, input.branchId, input.currency, terms, today])).digest("hex");
  const commit = input.previewKey !== undefined;
  if (commit && input.previewKey !== key) throw new ApiError(409, "The import changed. Preview the file again.");
  if (commit && errors.length) throw new ApiError(422, "Fix the listed rows before importing");

  return prisma.$transaction(async (tx) => {
    const branch = await tx.branch.findFirst({
      where: { id: input.branchId, businessId: user.businessId, active: true },
      select: { id: true },
    });
    if (!branch) throw new ApiError(404, "Branch not found");

    const existing = await tx.pawn.findMany({
      where: { businessId: user.businessId, txnNo: { in: rows.map(({ data }) => data.txnNo) } },
      select: { txnNo: true },
    });
    const previous = new Set(existing.map((row) => row.txnNo));
    const pending = rows.filter(({ data }) => !previous.has(data.txnNo));
    const saved = commit && pending.length ? await tx.pawn.createManyAndReturn({
      data: pending.map(({ data }) => ({
        ...terms, ...data, businessId: user.businessId, branchId: branch.id, currency: input.currency,
        createdById: user.id, payoutWalletId: null,
      })),
      select: { id: true, txnNo: true },
      skipDuplicates: true,
    }) : [];
    if (saved.length) await audit(tx, {
      businessId: user.businessId, userId: user.id, branchId: branch.id, action: "IMPORT",
      module: "pawn", resourceType: "Pawn", after: { source: "opening balances", currency: input.currency, pawns: saved },
    });

    return {
      key, errors, ready: pending.length,
      skipped: rows.length - (commit ? saved.length : pending.length), imported: saved.length,
      rows: rows.map(({ row, data }) => ({
        row, txnNo: data.txnNo, itemName: data.itemName, customerName: data.customerName, dueDate: data.dueDate,
        marketValue: data.marketValue, principal: data.principal + data.capitalizedInterest, monthlyRateBps: data.monthlyRateBps,
        duplicate: previous.has(data.txnNo),
      })),
    };
  });
}
