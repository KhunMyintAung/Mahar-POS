import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PawnVoucher, type Pawn } from "@/components/PawnVoucher";
import { DEFAULT_PAWN_TERMS } from "@/lib/pawnTerms";

it("prints the renewed balance and interest without disclosing the market valuation", () => {
  const pawn: Pawn = {
    ...DEFAULT_PAWN_TERMS,
    id: "pawn", txnNo: "PWN-000001", customerName: "Customer", customerPhone: null,
    itemName: "Phone", serial: null, condition: "Screen scratched", branchId: "counter",
    marketValue: "30000000", principal: "20000000", currency: "MMK", date: "2026-12-14",
    dueDate: "2027-01-14", graceUntil: "2027-02-14", renewedFrom: "2027-01-14", status: "ACTIVE",
    closedDate: null, interestPaid: null, capitalizedInterest: "2000000",
  };
  const html = renderToStaticMarkup(createElement(PawnVoucher, { pawn, printableRef: null }));
  expect(html).toContain("2027-02-14");
  expect(html).toContain("220,000 MMK");
  expect(html).toContain("22,000 MMK");
  expect(html).toContain("Screen scratched");
  expect(html).not.toContain("300,000");
  expect(html).not.toContain("Market value");
  expect(html).not.toContain("Early redemption");
});
