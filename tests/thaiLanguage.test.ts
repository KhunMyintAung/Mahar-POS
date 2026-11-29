import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { TH } from "@/lib/i18n/th";
import { TH_PATTERNS } from "@/lib/i18n/thPatterns";
import { businessDateOf, dateRangeUtc, setShopZone, setZoneResolver } from "@/lib/dates";
import { inCurrency } from "@/lib/currency";
import { fmtMoneyPlain } from "@/lib/format";
import { onBusinessDay, sumWalletDay } from "@/lib/walletDay";
import { inBusinessPeriod } from "@/lib/movementPeriod";

const root = path.resolve(import.meta.dirname, "..");
function thai(value: string): string {
  if (TH[value]) return TH[value];
  for (const [pattern, formatter] of TH_PATTERNS) {
    const match = value.match(pattern);
    if (match) return formatter(...match.slice(1));
  }
  return value;
}

afterEach(() => {
  setShopZone(null);
  setZoneResolver(() => undefined);
});

describe("Thai language integration", () => {
  it("keeps a Thai entry for every exact UI label supported in Myanmar", () => {
    const text = fs.readFileSync(path.join(root, "src/components/LanguageProvider.tsx"), "utf8");
    const source = ts.createSourceFile("LanguageProvider.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const keys: string[] = [];
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === "MM" && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
        for (const p of node.initializer.properties) {
          if (ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name)) keys.push(p.name.text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(keys.length).toBeGreaterThan(2100);
    expect(keys.filter((key) => !TH[key]?.trim())).toEqual([]);
    expect(Object.values(TH).some((value) => value.includes("\uFFFD"))).toBe(false);
    for (const label of ["Other expense today", "Till sales", "Net cash movement", "Add cost item", "Third-party print app", "Show them"]) {
      expect(TH[label]).toMatch(/[\u0E00-\u0E7F]/);
    }
  });

  it("translates new singular/plural dashboard and report lines, keeping old forms", () => {
    expect(thai("1 sale")).toBe("ขาย 1 ครั้ง");
    expect(thai("2 sales")).toBe("ขาย 2 ครั้ง");
    expect(thai("2 sale(s)")).toBe("ขาย 2 ครั้ง");
    expect(thai("1 item in stock")).toBe("สินค้าในสต็อก 1 รายการ");
    expect(thai("7 items in stock")).toBe("สินค้าในสต็อก 7 รายการ");
    expect(thai("3 days with no income or expense.")).toBe("3 วันที่ไม่มีรายรับหรือรายจ่าย");
    expect(thai("1 day with no income or expense.")).toBe("1 วันที่ไม่มีรายรับหรือรายจ่าย");
  });

  it("keeps Thai subtitles and baht amounts without turning them into MMK", () => {
    expect(thai("Includes till sales 1,234.⁵⁰ THB")).toBe("รวมยอดขายหน้าร้าน 1,234.⁵⁰ THB");
    expect(thai("800 THB above cost")).toBe("800 THB สูงกว่าต้นทุน");
    expect(inCurrency("Charge (MMK)", "THB")).toBe("Charge (THB)");
    expect(fmtMoneyPlain(12345n, "THB")).toBe("123.45 THB");
    const totals = sumWalletDay([
      { direction: "DEBIT", amount: 10000n, refType: "SALE", currency: "THB" },
      { direction: "DEBIT", amount: 2345n, refType: "INCOME", currency: "THB" },
      { direction: "CREDIT", amount: 500n, refType: "WITHDRAW", currency: "THB" },
      { direction: "DEBIT", amount: 900n, refType: "SALE", currency: "USD" },
    ]);
    expect(totals.THB).toMatchObject({ moneyIn: 12345n, salesIn: 10000n, moneyOut: 500n, withdrawals: 500n });
    expect(totals.USD.salesIn).toBe(900n);
  });

  it("uses the Thai shop midnight, not Yangon or the Thai Buddhist calendar", () => {
    const at = new Date("2026-11-28T17:15:00Z");
    setShopZone("Asia/Bangkok");
    expect(businessDateOf(at)).toBe("2026-11-29");
    expect(onBusinessDay(at, "2026-11-29")).toBe(true);
    expect(onBusinessDay(at, "2026-11-28")).toBe(false);
    expect(inBusinessPeriod(at, "2026-11-29")).toBe(true);
    const range = dateRangeUtc("2026-11-29");
    expect(range.gte.toISOString()).toBe("2026-11-28T17:00:00.000Z");
    expect(range.lt.toISOString()).toBe("2026-11-29T17:00:00.000Z");
    setShopZone("Asia/Yangon");
    expect(businessDateOf(at)).toBe("2026-11-28");
  });
});
