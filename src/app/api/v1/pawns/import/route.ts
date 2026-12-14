import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, json, parseBody, withAuth } from "@/lib/api";
import { CURRENCIES } from "@/lib/currency";
import { PAWN_IMPORT_FILENAME, PAWN_IMPORT_LIMIT, pawnImportTemplate } from "@/lib/pawnImport";
import { importPawnOpenings } from "@/services/pawnImportService";
import { requireEnabledPawnTerms } from "@/services/pawnSettingsService";

const bodySchema = z.object({
  csv: z.string().min(1).max(PAWN_IMPORT_LIMIT),
  branchId: z.string().trim().min(1),
  currency: z.enum(CURRENCIES),
  previewKey: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});

export const GET = withAuth("pawn.manage", async ({ user }) => {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can import pawn balances");
  await requireEnabledPawnTerms(user.businessId);
  return new NextResponse(pawnImportTemplate(), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${PAWN_IMPORT_FILENAME}"`,
      "cache-control": "private, no-store",
    },
  });
});

export const POST = withAuth("pawn.manage", async ({ req, user }) => {
  if (user.roleName !== "Owner") throw new ApiError(403, "Only the owner can import pawn balances");
  const terms = await requireEnabledPawnTerms(user.businessId);
  return json(await importPawnOpenings(user, await parseBody(req, bodySchema), terms));
});
