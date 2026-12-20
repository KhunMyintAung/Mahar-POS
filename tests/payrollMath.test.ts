import { describe, expect, it } from "vitest";
import { grossBasePay, guaranteeFund, maskedPay, netSalary, paySlipHtml } from "@/lib/payrollMath";

describe("salary privacy", () => {
  it("hides pay until it is asked for", () => {
    expect(maskedPay("MMK")).toBe("**** MMK");
    expect(maskedPay("THB")).toBe("**** THB");
  });
});

describe("gross base pay", () => {
  it("adds the attendance bonus into basic pay", () => {
    expect(grossBasePay(300_000n, 20_000n)).toBe(320_000n);
    expect(grossBasePay(300_000n, 0n)).toBe(300_000n);
  });

  it("pays that gross, then takes off absence, advance and the deposit", () => {
    const net = netSalary({
      basic: 300_000n,
      attendanceBonus: 20_000n,
      absentDeduction: 10_000n,
      advance: 5_000n,
      commission: 0n,
      otherBonus: 1_000n,
      otherDeduction: 0n,
      deposit: 2_000n,
    });
    expect(net).toBe(304_000n);
  });
});

describe("guarantee fund on the pay slip", () => {
  it("keeps last month's deposit, adds this month, and takes a withdrawal off the deposit", () => {
    const fund = guaranteeFund({
      month: "2026-11",
      payments: [
        { month: "2026-10", deposit: 1_000n, bonusHeld: 0n },
        { month: "2026-11", deposit: 1_000n, bonusHeld: 0n },
      ],
      profits: [],
      withdrawals: [{ month: "2026-11", amount: 400n }],
    });
    expect(fund).toEqual({ previous: 1_000n, currentMonth: 1_000n, withdrawn: 400n, remaining: 1_600n });
  });

  it("takes a profit bonus out before the deposit", () => {
    const fund = guaranteeFund({
      month: "2026-11",
      payments: [{ month: "2026-10", deposit: 1_000n, bonusHeld: 0n }],
      profits: [{ month: "2026-10", amount: 500n }],
      withdrawals: [{ month: "2026-11", amount: 700n }],
      pendingDeposit: 1_000n,
    });
    expect(fund).toEqual({ previous: 1_000n, currentMonth: 1_000n, withdrawn: 200n, remaining: 1_800n });
  });
});

describe("pay slip", () => {
  const html = paySlipHtml({
    shopName: "Mahar Phone",
    staffName: "Su Su",
    month: "2026-11",
    currency: "MMK",
    basic: 30_000_000n,
    attendanceBonus: 2_000_000n,
    absentDays: 1,
    absentDeduction: 1_000_000n,
    otherBonus: 500_000n,
    advance: 200_000n,
    commission: 0n,
    otherDeduction: 0n,
    deposit: 100_000n,
    net: 31_200_000n,
    guarantee: { previous: 100_000n, currentMonth: 100_000n, withdrawn: 0n, remaining: 200_000n },
  });

  it("names the shop, the person and the month", () => {
    expect(html).toContain("Mahar Phone");
    expect(html).toContain("Su Su");
    expect(html).toContain("November 2026");
  });

  it("shows gross base pay, the absence, the other bonus, the advance and a large net", () => {
    expect(html).toContain("Basic salary");
    expect(html).toContain("Attendance bonus");
    expect(html).toContain("Gross base pay");
    expect(html).toContain("320,000");
    expect(html).toContain("Absent days");
    expect(html).toContain(">1<");
    expect(html).toContain("Absence deduction");
    expect(html).toContain("Other bonus");
    expect(html).toContain("Advance");
    expect(html).toContain('class="row net"');
    expect(html).toContain("Net salary");
    expect(html).toContain("312,000");
  });

  it("is a 70mm slip inside the printable area on the 80mm roll, and follows the app language when one is passed", () => {
    expect(html).toContain("width: 70mm");
    expect(html).not.toContain("58mm");
    const mm = paySlipHtml({
      shopName: "Shop", shopLogo: "data:image/png;base64,aaaa", staffName: "Su Su", month: "2026-11", currency: "MMK",
      basic: 1n, attendanceBonus: 0n, absentDays: 0, absentDeduction: 0n, otherBonus: 0n, advance: 0n,
      commission: 0n, otherDeduction: 0n, deposit: 0n, net: 1n,
      guarantee: { previous: 0n, currentMonth: 0n, withdrawn: 0n, remaining: 0n },
    }, "mm");
    expect(mm).toContain("လစာစလစ်");
    expect(mm).toContain("အခြေခံလစာ");
    expect(mm).toContain("data:image/png;base64,aaaa");
    expect(mm).not.toContain("Basic salary");
    expect(mm).not.toContain("Pay slip");
    expect(mm).toContain("နိုဝင်ဘာ 2026");
  });

  it("summarises the guarantee fund", () => {
    expect(html).toContain("Deposit / Guarantee fund");
    expect(html).toContain("Previous balance");
    expect(html).toContain("This month");
    expect(html).toContain("Withdrawn");
    expect(html).toContain("Remaining balance");
    expect(html).toContain("1,000");
    expect(html).toContain("2,000");
  });
});
