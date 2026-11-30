import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync(new URL("../src/components/AppShell.tsx", import.meta.url), "utf8");
const nav = src.split("const NAV: NavItem[] = [")[1]?.split("\n];")[0];

describe("withdraw belongs inside Money Service, not the sidebar", () => {
  it("has no standalone withdrawal or transfer sidebar entry", () => {
    expect(nav).toBeDefined();
    expect(nav).not.toMatch(/href: "\/(withdraw|transfer)"/);
    expect(nav).toMatch(/href: "\/wallets"[^\n]*tabs: WALLET_TABS/);
    expect(src).toMatch(/href: "\/money-service", label: "Transfer & Cash-out"/);
  });

  it("no longer offers the owner's withdrawal through Money Service", () => {
    const line = src.split("\n").find((l) => l.includes('href: "/money-service"')) ?? "";
    expect(line).toMatch(/perm: "wallet.transfer", feature: "transfers"/);
    expect(line).not.toContain("alternativeAccess");
    expect(line).not.toContain("/withdraw");
    expect(src).toContain("hasPerm(t.perm) && featureEnabled(t.feature)");
  });

  it("retains the direct withdrawal URL's module guard without rendering it in the menu", () => {
    expect(src).toMatch(/const COMPAT_WALLET_PAGES[^=]*= \[\s*\{ href: "\/withdraw", feature: "withdraw" \}/);
    expect(src).toContain("[...NAV, ...WALLET_TABS, ...COMPAT_WALLET_PAGES].some(");
    expect(src).toContain("navPathActive(t, pathname)");
  });

  it("preserves the compatibility page and its withdrawal API behavior", () => {
    const page = readFileSync(new URL("../src/app/(app)/withdraw/page.tsx", import.meta.url), "utf8");
    expect(page).toContain('"/api/v1/income-expense?type=WITHDRAW&pageSize=100"');
    expect(page).toContain('type: "WITHDRAW"');
    expect(page).toContain('hasPerm("wallet.reverse")');
    expect(page).toContain("/reverse");
  });
});
