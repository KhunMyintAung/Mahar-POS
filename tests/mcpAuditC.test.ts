import { describe, it, expect, vi } from "vitest";

// readTools/extraReadTools query through @/lib/prisma; stub it so the branch
// validation helper can be exercised without a database. Two branches exist
// in business "biz1": branch-ok (in the token scope) and branch-other (not).
vi.mock("@/lib/prisma", () => ({
  prisma: {
    branch: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; businessId: string } }) =>
        where.businessId === "biz1" && (where.id === "branch-ok" || where.id === "branch-other")
          ? { id: where.id }
          : null,
      ),
    },
  },
}));

import {
  assertNoAliasConflict,
  checkBranchArg,
  isValidBranchIdFormat,
  readTools,
  validateBranchArg,
} from "../src/lib/mcp/readTools";
import { extraReadTools } from "../src/lib/mcp/extraReadTools";
import type { McpContext } from "../src/lib/mcp/types";

const ctx: McpContext = {
  businessId: "biz1",
  tokenId: "tok1",
  tokenName: "audit-c",
  scopes: ["read"],
  branchIds: ["branch-ok"],
};
const allBranchesCtx: McpContext = { ...ctx, branchIds: [] };

describe("branch id format", () => {
  it("accepts uuids and legacy slugs, rejects spaces/symbols/empty", () => {
    expect(isValidBranchIdFormat("3f8a2c1e-1234-4abc-9def-0123456789ab")).toBe(true);
    expect(isValidBranchIdFormat("branch-ok")).toBe(true);
    expect(isValidBranchIdFormat("")).toBe(false);
    expect(isValidBranchIdFormat("has space")).toBe(false);
    expect(isValidBranchIdFormat("a/b")).toBe(false);
    expect(isValidBranchIdFormat("-leading")).toBe(false);
    expect(isValidBranchIdFormat(42)).toBe(false);
    expect(isValidBranchIdFormat(undefined)).toBe(false);
  });
});

describe("checkBranchArg (pure)", () => {
  it("no branchId requested is always ok", () => {
    expect(checkBranchArg(undefined, false, ["branch-ok"])).toEqual({ ok: true });
    expect(checkBranchArg(null, false, [])).toEqual({ ok: true });
  });

  it("malformed or unknown branch is BRANCH_NOT_FOUND", () => {
    for (const [id, exists] of [["bad id!", true], ["missing", false]] as const) {
      const r = checkBranchArg(id, exists, []);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("BRANCH_NOT_FOUND");
        expect(r.message).toContain("BRANCH_NOT_FOUND");
      }
    }
  });

  it("existing branch outside token scope is BRANCH_FORBIDDEN", () => {
    const r = checkBranchArg("branch-other", true, ["branch-ok"]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("BRANCH_FORBIDDEN");
      expect(r.message).toContain("BRANCH_FORBIDDEN");
    }
  });

  it("in-scope branch, and any existing branch for an all-branches token, is ok", () => {
    expect(checkBranchArg("branch-ok", true, ["branch-ok"])).toEqual({ ok: true });
    expect(checkBranchArg("branch-other", true, [])).toEqual({ ok: true });
  });

  it("existence is decided before scope (unknown + out of scope = NOT_FOUND)", () => {
    const r = checkBranchArg("missing", false, ["branch-ok"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("BRANCH_NOT_FOUND");
  });
});

describe("validateBranchArg (database-backed)", () => {
  it("resolves for no branchId and for an in-scope branch", async () => {
    await expect(validateBranchArg(ctx, undefined)).resolves.toBeUndefined();
    await expect(validateBranchArg(ctx, "branch-ok")).resolves.toBeUndefined();
    await expect(validateBranchArg(allBranchesCtx, "branch-other")).resolves.toBeUndefined();
  });

  it("throws BRANCH_NOT_FOUND for malformed and unknown ids", async () => {
    await expect(validateBranchArg(ctx, "bad id!")).rejects.toThrow(/BRANCH_NOT_FOUND/);
    await expect(validateBranchArg(ctx, "missing-id")).rejects.toThrow(/BRANCH_NOT_FOUND/);
  });

  it("throws BRANCH_FORBIDDEN for a real branch outside the token scope", async () => {
    await expect(validateBranchArg(ctx, "branch-other")).rejects.toThrow(/BRANCH_FORBIDDEN/);
  });
});

describe("alias conflicts", () => {
  it("one spelling, or both with the same value, is fine", () => {
    expect(() => assertNoAliasConflict({ include_inactive: true })).not.toThrow();
    expect(() =>
      assertNoAliasConflict({ include_inactive: true, includeInactive: true }),
    ).not.toThrow();
    expect(() => assertNoAliasConflict({})).not.toThrow();
  });

  it("both spellings with different values is an error", () => {
    expect(() =>
      assertNoAliasConflict({ include_inactive: true, includeInactive: false }),
    ).toThrow(/ALIAS_CONFLICT/);
    expect(() => assertNoAliasConflict({ customer_id: "a", customerId: "b" })).toThrow(
      /ALIAS_CONFLICT/,
    );
    expect(() =>
      assertNoAliasConflict({ payment_status: "PAID", paymentStatus: "UNPAID" }),
    ).toThrow(/ALIAS_CONFLICT/);
    expect(() => assertNoAliasConflict({ imei: "111", serial: "222" })).toThrow(/ALIAS_CONFLICT/);
  });
});

describe("read tool wiring", () => {
  const byName = new Map([...readTools, ...extraReadTools].map((t) => [t.name, t]));

  it("every read/extra tool is annotated idempotent", () => {
    for (const t of [...readTools, ...extraReadTools]) {
      expect(t.idempotent, t.name).toBe(true);
    }
  });

  it("branch-filter tools across areas reject an unknown branchId", async () => {
    const names = [
      "dashboard_summary", "list_items", "stock_levels", "sales_history",
      "list_purchases", "list_repairs", "list_wallets", "credit_balances",
      "reports_summary", "list_audit_logs", // readTools
      "list_pawns", "daily_close_status", "list_stock_transfers", // extraReadTools
    ];
    for (const name of names) {
      const t = byName.get(name);
      expect(t, name).toBeDefined();
      await expect(
        t!.run(ctx, { branchId: "missing-id", limit: 50, offset: 0 } as never),
        name,
      ).rejects.toThrow(/BRANCH_NOT_FOUND/);
    }
  });

  it("branch-filter tools reject an out-of-scope branchId as BRANCH_FORBIDDEN", async () => {
    for (const name of ["dashboard_summary", "list_pawns"]) {
      const t = byName.get(name)!;
      await expect(
        t.run(ctx, { branchId: "branch-other", limit: 50, offset: 0 } as never),
        name,
      ).rejects.toThrow(/BRANCH_FORBIDDEN/);
    }
  });

  it("alias conflict is rejected before the tool runs", async () => {
    const t = byName.get("list_wallets")!;
    await expect(
      t.run(ctx, { include_inactive: true, includeInactive: false, limit: 50, offset: 0 } as never),
    ).rejects.toThrow(/ALIAS_CONFLICT/);
  });
});
