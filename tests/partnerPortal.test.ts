import { expect, it } from "vitest";
import { mergePortalReceipt, partnerMonthlyMargins, partnerPriceMargin, partnerShopSlug, portalAmountDue, portalIntakeComment, portalNeedsDecision, portalPublicOperation, portalReceiptTotal, portalReceiptWithDetails, portalRowFilter, portalRowSchema, publicPortalRows } from "../src/lib/partnerPortal";

it("exposes only Partner fields and applies decisions only to the quoted version", () => {
  const row = portalRowSchema.parse({
    no: "PR-0101", model: "Demo phone", owner: "", work: "Screen", status: "အတည်ပြုရန်", fee: "19000000",
    receivedAt: "2026-12-17T04:00:00.000Z", quoteVersion: "v2", notes: "Private", wallet: "Cash",
  });
  expect(row).not.toHaveProperty("notes");
  expect(row).not.toHaveProperty("wallet");
  const decision = { no: row.no, at: "2026-12-17T05:00:00.000Z", approved: true };
  expect(publicPortalRows([row], [{ ...decision, quoteVersion: "v1" }])).toEqual([row]);
  expect(publicPortalRows([row], [{ ...decision, quoteVersion: "v2" }])[0]).toMatchObject({
    status: "အတည်ပြုပြီး", quoteVersion: undefined,
  });
});

it("keeps each Partner name readable in the link", () => {
  expect(partnerShopSlug("  Mahar Shwe Mobile  ")).toBe("mahar-shwe-mobile");
  expect(partnerShopSlug("မဟာ ရွှေ")).toBe("မဟာ-ရွှေ");
});

it("shows the whole batch on one slip and excludes settled repairs from the amount due", () => {
  const at = "2026-12-17T04:00:00.000Z";
  const rows = [7600050, 2600000, 19000000].map((amount, index) => portalRowSchema.parse({
    no: `PR-000${index}`, model: "Demo phone", owner: "", work: "Screen", status: "ပြင်ပြီး",
    fee: String(amount), due: String(amount), receivedAt: at, deliveredAt: at,
  }));
  const receipt = {
    id: "PS-0001", paidAt: at,
    lines: rows.slice(0, 2).map(({ no, model, receivedAt, deliveredAt, due }) => ({ no, model, receivedAt, deliveredAt, amount: due! })),
  };
  expect(portalReceiptTotal(receipt)).toBe(10200050n);
  expect(portalAmountDue(rows, [])).toBe(29200050n);
  expect(portalAmountDue(rows, [receipt])).toBe(19000000n);
});

it("calculates an optional Partner margin without changing the settlement", () => {
  expect(partnerPriceMargin(undefined, "19000000")).toBeNull();
  expect(partnerPriceMargin("22000000", undefined)).toBeNull();
  expect(partnerPriceMargin("22000000", "19000000")).toBe(3000000n);
  expect(partnerPriceMargin("0", "19000000")).toBe(-19000000n);
});

it("keeps active work out of the later stages and accepts legacy portal rows", () => {
  const row = portalRowSchema.parse({
    no: "PR-0102", model: "Demo phone", owner: "", work: "Screen", status: "ပြင်ဆင်နေဆဲ",
    receivedAt: "2026-12-17T04:00:00.000Z",
  });
  expect(portalRowFilter(row, false)).toBe("active");
  expect(portalRowFilter({ ...row, stage: "DONE" }, false)).toBe("repaired");
  expect(portalRowFilter({ ...row, status: "ပြင်ပြီး" }, false)).toBe("repaired");
  expect(portalRowFilter({ ...row, deliveredAt: row.receivedAt }, false)).toBe("collected");
  expect(portalRowFilter({ ...row, deliveredAt: row.receivedAt }, true)).toBe("settled");
  expect(portalRowFilter({ ...row, stage: "CANNOT_REPAIR" }, false)).toBeNull();
});

it("groups collected repairs by local month and excludes missing prices and declined repairs from margin", () => {
  const base = {
    no: "PR-0102", model: "Demo phone", owner: "", work: "Screen", status: "ပြင်ပြီး",
    receivedAt: "2026-11-28T04:00:00.000Z", fee: "5000000",
  };
  const report = partnerMonthlyMargins([
    { ...base, deliveredAt: "2026-11-30T17:29:59.000Z", customerPrice: "7500000" },
    { ...base, deliveredAt: "2026-11-30T17:30:00.000Z", customerPrice: "4900000" },
    { ...base, deliveredAt: "2026-12-04T04:00:00.000Z" },
    { ...base, deliveredAt: "2026-12-05T04:00:00.000Z", customerPrice: "7500000", stage: "DECLINED" },
    { ...base, customerPrice: "7500000" },
  ]);
  expect(report).toEqual([
    { month: "2026-12", count: 1, missing: 1, customer: 4900000n, shop: 5000000n, margin: -100000n },
    { month: "2026-11", count: 1, missing: 0, customer: 7500000n, shop: 5000000n, margin: 2500000n },
  ]);
});

it("accepts multiline Partner comments and rejects blank comments", () => {
  const comment = { action: "comment", id: "a6dc6625-1a6e-4828-ade2-ec1df1bd0215", no: "PR-0102", text: "ဒီအလုံးမပြင်တော့ဘူး\n၅၀,၀၀၀ အောက် မပြင်တော့ဘူး" };
  expect(portalPublicOperation.parse(comment)).toEqual(comment);
  expect(portalPublicOperation.safeParse({ ...comment, text: "   " }).success).toBe(false);
});

it("allows a Partner comment with either quote decision and keeps it optional", () => {
  const decision = { action: "decide", no: "PR-0102", quoteVersion: "v1", approved: false };
  expect(portalPublicOperation.parse(decision)).toEqual(decision);
  expect(portalPublicOperation.parse({ ...decision, comment: "  ဒီအလုံး မပြင်တော့ပါ  " }))
    .toEqual({ ...decision, comment: "ဒီအလုံး မပြင်တော့ပါ" });
  expect(portalPublicOperation.parse({ ...decision, approved: true, comment: "ပြင်ပေးပါ" }))
    .toMatchObject({ approved: true, comment: "ပြင်ပေးပါ" });
});

it("flags only sent quotes that still need a Partner decision", () => {
  const row = portalRowSchema.parse({
    no: "PR-0102", model: "Demo phone", owner: "", work: "Screen", status: "အတည်ပြုရန်",
    receivedAt: "2026-12-17T04:00:00.000Z", quoteVersion: "v2", stage: "WAITING",
  });
  expect(portalNeedsDecision({ ...row, stage: "CHECKING" })).toBe(false);
  expect(portalNeedsDecision({ ...row, quoteVersion: undefined })).toBe(false);
  expect(portalNeedsDecision({ ...row, stage: undefined })).toBe(true);
  expect(portalNeedsDecision(row)).toBe(true);
  const [approved] = publicPortalRows([row], [{
    no: row.no, quoteVersion: "v2", approved: true, at: row.receivedAt,
  }]);
  expect(portalNeedsDecision(approved)).toBe(false);
});

it("keeps the fault and initial comment with each phone in a Partner intake", () => {
  const first = { requestId: "a6dc6625-1a6e-4828-ade2-ec1df1bd0215", model: "iPhone 13", owner: "", issue: "မှန်ကွဲ", comment: "အရင် ဖုန်းဆက်ပါ" };
  const second = { requestId: "e9a97893-cbf8-47ab-9c69-c6afa5a4c74c", model: "Redmi Note", owner: "", issue: "", comment: "USB စစ်ပေးပါ" };
  const batch = { action: "intake-batch", items: [first, second] };
  expect(portalPublicOperation.parse(batch)).toEqual(batch);
  expect(portalPublicOperation.safeParse({ ...batch, items: [first, first] }).success).toBe(false);
  expect(portalPublicOperation.safeParse({ ...batch, items: [{ ...second, comment: undefined }] }).success).toBe(false);
  expect(portalIntakeComment({ ...second, at: "2026-12-17T04:00:00Z" }, "PR-0102"))
    .toMatchObject({ id: second.requestId, no: "PR-0102", text: second.comment });
});

it("can fill missing slip details from legacy repairs without changing settled amounts", () => {
  const paidAt = "2026-12-18T04:00:00Z";
  const saved = { id: "PS-0001", paidAt, lines: [{ no: "PR-0001", model: "iPhone", receivedAt: paidAt, amount: "7600000" }] };
  const incoming = portalReceiptWithDetails(saved, new Map([["PR-0001", { owner: "နမူနာ", work: "မှန်ကွဲ" }]]));
  expect(mergePortalReceipt(saved, incoming)).toEqual(incoming);
  expect(portalReceiptTotal(incoming)).toBe(7600000n);
  const changed = { ...incoming, lines: [{ ...incoming.lines[0], amount: "7700000" }] };
  expect(mergePortalReceipt(incoming, changed)).toBeNull();
});
