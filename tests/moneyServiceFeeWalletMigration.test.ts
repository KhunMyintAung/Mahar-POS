import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Production failed with P2022 because the schema had MoneyService.feeWalletId but no
// migration created it. Keep the column's migration in the deployable history.
describe("MoneyService fee wallet migration", () => {
  const dir = path.join(process.cwd(), "prisma", "migrations");
  const sql = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => readFileSync(path.join(dir, d.name, "migration.sql"), "utf8"))
    .join("\n");

  it("schema still declares the nullable column", () => {
    const schema = readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    expect(schema).toMatch(/feeWalletId\s+String\?/);
  });

  it("a migration adds the column", () => {
    expect(sql).toMatch(/ALTER TABLE "MoneyService" ADD COLUMN (IF NOT EXISTS )?"feeWalletId" TEXT/);
  });
});
