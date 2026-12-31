import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PawnVoucher, type Pawn } from "@/components/PawnVoucher";
import { PawnPaymentSlip } from "@/components/PawnPaymentSlip";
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

it("prints a saved payment reference and its allocation with the PNG fallback logo", () => {
  const html = renderToStaticMarkup(createElement(PawnPaymentSlip, {
    pawn: { txnNo: "PWN-000007", customerName: "Test customer", itemName: "Phone", currency: "MMK" },
    transaction: {
      id: "receipt-1", createdAt: "2026-12-13T18:00:00Z", action: "PAY_INTEREST", received: "800000",
      interest: "600000", prepaid: "200000", prepaidApplied: "0", principal: "0", refund: "0",
      remainingInterest: "0", prepaidBalance: "200000", deadline: "2027-01-14", walletId: "cash", walletName: "Internal cash",
      interestDiscount: "0", note: null,
    },
    printableRef: null,
  }));
  expect(html).toContain("mahar-mark.png");
  expect(html).toContain("PWN-000007");
  expect(html).toContain("receipt-1");
  expect(html).toContain("14 Dec");
  expect(html).toContain("8,000 MMK");
  expect(html).toContain("6,000 MMK");
  expect(html).toContain("2,000 MMK");
  expect(html).not.toContain("Internal cash");
});
