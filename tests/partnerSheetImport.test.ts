import { describe, expect, it } from "vitest";
import { mapPartnerSheet, mergeIntoWorkspace, parseSheetDate, parseSheetPayment } from "../scripts/partner-sheet-import-lib.mjs";
import { partnerJobPayment, partnerSheetTotals, partnerWorkspaceInput } from "../src/lib/partnerWorkspace";

describe("partner sheet import mapping", () => {
  it("parses sheet dates with and without times", () => {
    expect(parseSheetDate("08/12/2026")).toBe("2026-12-08T00:00:00+06:30");
    expect(parseSheetDate("10/12/2026 11:20:26 am")).toBe("2026-12-10T11:20:26+06:30");
    expect(parseSheetDate("08/12/2026 03:00:09 pm")).toBe("2026-12-08T15:00:09+06:30");
    expect(parseSheetDate("")).toBeNull();
    expect(parseSheetDate("not a date")).toBeNull();
  });

  it("reads payment cells: batch Paid note kept, unsettled is null", () => {
    expect(parseSheetPayment("Paid 1628000 1/12/26")).toBe("Paid 1628000 1/12/26");
    expect(parseSheetPayment("မရှင်းရသေး ⏳")).toBeNull();
    expect(parseSheetPayment("")).toBeNull();
  });

  it("maps statuses, strips emoji, and keeps customer price separate from cost", () => {
    const { jobs } = mapPartnerSheet([{
      partner: "AC",
      rows: [
        { date: "09/04/2026", voucher: "AC4044", owner: "ရှိုင်းအောင်", model: "Redmi Note12", part: "TL",
          status: "ပြင်ပြီး ✅", cost: "230000", collected: "ယူပြီး ✅", note: "",
          customerPrice: "250000 ကျမယ် အကြောင်းပြန်ရန်", technician: "Khun Mg Ponn", pickup: "09/05/2026", payment: "မရှင်းရသေး ⏳" },
        { date: "21/10/2026", voucher: "AC4599", owner: "", model: "Redmi K30", part: "Network IC",
          status: "ပြင်မရ ❌", cost: "", collected: "မယူရသေး ⏳", pickup: "", payment: "" },
        { date: "30/11/2026", voucher: "", owner: "AC", model: "", part: "CEIR",
          status: "ပြင်ရန် ⏳", cost: "12,000", collected: "မယူရသေး ⏳", pickup: "", payment: "Paid 12000 2/12/26" },
      ],
    }]);
    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toMatchObject({
      no: "AC4044", shop: "AC", status: "DONE", quote: "230000", customerPrice: "250000",
      deliveredAt: "2026-05-09T00:00:00+06:30", technician: { name: "Khun Mg Ponn" },
    });
    expect(jobs[0].notes).toContain("ကျမယ်");
    expect(jobs[0].paidNote).toBeUndefined();
    expect(JSON.stringify(jobs)).not.toMatch(/✅|⏳|❌/);
    expect(jobs[1]).toMatchObject({ status: "CANNOT_REPAIR", owner: "", quote: "" });
    expect(jobs[1].deliveredAt).toBeUndefined();
    expect(jobs[2]).toMatchObject({ status: "READY_TO_START", model: "Unknown", quote: "12000", paidNote: "Paid 12000 2/12/26" });
    expect(jobs[2].no).toMatch(/^AC\d{4}$/);
    // Imported jobs satisfy the workspace schema.
    expect(() => partnerWorkspaceInput.parse({ revision: 0, partners: [{ name: "AC", contact: "" }], jobs })).not.toThrow();
  });

  it("dedupes by voucher against existing jobs and within the batch", () => {
    const input = [{ partner: "BOBO", rows: [
      { date: "01/11/2026", voucher: "BO4794", model: "Tecno Go 1s", part: "LOCK", status: "ပြင်ပြီး ✅",
        cost: "11000", collected: "ယူပြီး ✅", pickup: "01/11/2026", payment: "Paid 1628000 1/12/26" },
      { date: "01/11/2026", voucher: "BO4794", model: "Tecno Go 1s", part: "LOCK", status: "ပြင်ပြီး ✅",
        cost: "11000", collected: "ယူပြီး ✅", pickup: "01/11/2026", payment: "" },
      { date: "02/11/2026", voucher: "BO4795", model: "Redmi 10A", part: "USB", status: "ပြင်ရန် ⏳", cost: "", collected: "", pickup: "", payment: "" },
    ] }];
    const existing = [{ no: "BO4795" }];
    const mapped = mapPartnerSheet(input, existing);
    expect(mapped.jobs.map((job: { no: string }) => job.no)).toEqual(["BO4794"]);
    expect(mapped.skipped).toBe(2);
    const merged = mergeIntoWorkspace({ revision: 3, partners: [], jobs: existing }, mapped);
    expect(merged.partners).toEqual([{ name: "BOBO", contact: "" }]);
    expect(merged.jobs).toHaveLength(2);
  });

  it("payment state and sheet totals treat paidNote as settled, never due", () => {
    const base = {
      shop: "AC", model: "M", owner: "", work: [], parts: [], approvalRequired: false,
      receivedAt: "2026-12-01T00:00:00+06:30",
    };
    const due = { ...base, no: "AC1", status: "DONE" as const, quote: "10000", deliveredAt: "2026-12-02T00:00:00+06:30" };
    const paidNote = { ...due, no: "AC2", paidNote: "Paid 10000 3/12/26" };
    const waiting = { ...base, no: "AC3", status: "DONE" as const, quote: "5000" };
    const repairing = { ...base, no: "AC4", status: "READY_TO_START" as const, quote: "" };
    expect(partnerJobPayment(due)).toBe("due");
    expect(partnerJobPayment(paidNote)).toBe("paid");
    expect(partnerSheetTotals([due, paidNote, waiting, repairing])).toEqual({
      dueCount: 1, dueAmount: 1000000n, waitingPickup: 1, inRepair: 1,
    });
  });
});
