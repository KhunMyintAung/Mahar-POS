import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("withdraw in the sidebar", () => {
  it("is a nav item gated by the withdraw flag", () => {
    const src = readFileSync(new URL("../src/components/AppShell.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/href: "\/withdraw", label: "Withdraw"[^\n]*feature: "withdraw"/);
  });
});
