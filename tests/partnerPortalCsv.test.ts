import { expect, it } from "vitest";
import { parseCsv } from "../src/lib/csv";
import { partnerPortalCsv } from "../src/lib/partnerPortalCsv";

it("exports the Partner's repair prices, margin and receipt without internal wallet data", () => {
  const at = "2026-12-17T04:00:00Z";
  const csv = partnerPortalCsv({
    partner: "Partner Demo",
    currency: "MMK",
    amountDue: "0",
    rows: [
      { no: "PR-0001", receivedAt: at, deliveredAt: at, model: "iPhone 13", owner: "=1+1", work: "မှန်လဲရန်",
        status: "ပြင်ပြီး", fee: "19000000", customerPrice: "22000050", due: "19000000" },
    ],
    receipts: [{ id: "PS-0001", paidAt: at, lines: [{ no: "PR-0001", model: "iPhone 13", receivedAt: at, deliveredAt: at, amount: "19000000" }] }],
    requests: [{ requestId: "demo-request", at, model: "Redmi", owner: "", issue: "USB", customerPrice: "150000" }],
  });

  expect(csv[0]).toBe("\uFEFF");
  expect(csv).not.toContain("Wallet");
  const [header, repair, request] = parseCsv(csv.slice(1));
  expect(header[9]).toBe("ဖောက်သည်ဈေး (MMK)");
  expect(repair).toEqual([
    "Partner Demo", "2026-12-17", "PR-0001", "'=1+1", "iPhone 13", "မှန်လဲရန်",
    "ပြင်ပြီး", "2026-12-17", "190000.00", "220000.50", "30000.50", "0.00", "ရှင်းပြီး", "PS-0001", "2026-12-17", "190000.00",
  ]);
  expect(request.slice(4, 10)).toEqual(["Redmi", "USB", "လက်ခံစစ်ဆေးရန်", "", "", "1500.00"]);
});
