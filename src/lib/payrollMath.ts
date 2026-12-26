import type { AppLanguage } from "@/lib/currency";
import { paySlipWords, slipMonthLabel } from "@/lib/slipCopy";
import { readAppLanguage } from "@/lib/slipLanguage";
import { fmtMoneyPlain as money } from "@/lib/format";

/** Payroll figures shared by the salary screen, the payment, and the pay slip.
 *
 *  The no-days-off bonus is part of basic pay, not a bonus held with the deposit:
 *  Gross base pay = basic salary + attendance bonus.
 *  Money is minor units. */

export function grossBasePay(basic: bigint, attendanceBonus: bigint): bigint {
  return basic + attendanceBonus;
}

export function netSalary(part: {
  basic: bigint;
  attendanceBonus: bigint;
  absentDeduction: bigint;
  advance: bigint;
  commission: bigint;
  otherBonus: bigint;
  otherDeduction: bigint;
  deposit: bigint;
}): bigint {
  return grossBasePay(part.basic, part.attendanceBonus)
    - part.absentDeduction
    - part.advance
    + part.commission
    + part.otherBonus
    - part.otherDeduction
    - part.deposit;
}

/** Salary figures hidden until someone asks to see that one person. */
export function maskedPay(currency = "MMK"): string {
  return `**** ${currency}`;
}

export interface DatedPay {
  date: string;
  amount: bigint;
}

/** An advance stays on the day it was given. The salary, whose net already includes the
 *  attendance bonus in basic pay, stays on payday. The bonus does not move the advance
 *  onto payday, and the advance is not added into the payday amount. */
export function separatePayDates(input: {
  payday: string;
  /** Net paid that day. The attendance bonus is already inside it. */
  net: bigint;
  advances: { date: string; amount: bigint }[];
}): { salary: DatedPay; advances: DatedPay[] } {
  return {
    salary: { date: input.payday, amount: input.net > 0n ? input.net : 0n },
    advances: input.advances.map((row) => ({ date: row.date, amount: row.amount })),
  };
}

export interface GuaranteeInput {
  month: string;
  payments: { month: string; deposit: bigint; bonusHeld: bigint }[];
  profits: { month: string; amount: bigint }[];
  withdrawals: { month: string; amount: bigint }[];
  /** Deposit this payday will keep, when that payment is not in `payments` yet. */
  pendingDeposit?: bigint;
}

export interface GuaranteeSummary {
  previous: bigint;
  currentMonth: bigint;
  withdrawn: bigint;
  remaining: bigint;
}

/** The guarantee fund for one payday. Withdrawals take a profit bonus first, then a
 *  no-days-off bonus that was held in the past, then the deposit. */
export function guaranteeFund(input: GuaranteeInput): GuaranteeSummary {
  const months = new Set<string>([input.month]);
  for (const row of input.payments) months.add(row.month);
  for (const row of input.profits) months.add(row.month);
  for (const row of input.withdrawals) months.add(row.month);

  let deposit = 0n;
  let bonus = 0n;
  let profit = 0n;
  let previous = 0n;
  let currentMonth = 0n;
  let withdrawn = 0n;

  for (const month of [...months].filter((m) => m <= input.month).sort()) {
    const addedDeposit = input.payments.filter((p) => p.month === month).reduce((n, p) => n + p.deposit, 0n)
      + (month === input.month ? input.pendingDeposit ?? 0n : 0n);
    const addedBonus = input.payments.filter((p) => p.month === month).reduce((n, p) => n + p.bonusHeld, 0n);
    const addedProfit = input.profits.filter((p) => p.month === month).reduce((n, p) => n + p.amount, 0n);
    deposit += addedDeposit;
    bonus += addedBonus;
    profit += addedProfit;
    let fromDeposit = 0n;
    for (const draw of input.withdrawals.filter((w) => w.month === month)) {
      let left = draw.amount;
      const take = (pot: bigint) => {
        const n = pot < left ? pot : left;
        left -= n;
        return n;
      };
      profit -= take(profit);
      bonus -= take(bonus);
      const dep = take(deposit);
      deposit -= dep;
      fromDeposit += dep;
    }
    if (month < input.month) previous = deposit;
    if (month === input.month) {
      currentMonth = addedDeposit;
      withdrawn = fromDeposit;
    }
  }
  return { previous, currentMonth, withdrawn, remaining: deposit };
}

export interface PaySlip {
  shopName: string;
  /** Settings → Business logo, as a data URL. Printed above the shop name. */
  shopLogo?: string | null;
  /** Settings → Business profile address (with city), under the shop name. */
  shopAddress?: string;
  shopPhone?: string | null;
  staffName: string;
  month: string;
  currency: string;
  basic: bigint;
  attendanceBonus: bigint;
  absentDays: number;
  absentDeduction: bigint;
  otherBonus: bigint;
  advance: bigint;
  commission: bigint;
  otherDeduction: bigint;
  deposit: bigint;
  net: bigint;
  guarantee: GuaranteeSummary;
}

function esc(value: string): string {
  return value.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}

/** 80mm pay slip. Net salary is the large line; the guarantee fund is its own block.
 *  The words follow the app language. A logo, when the shop has one, is on the slip. */
export function paySlipHtml(slip: PaySlip, language: AppLanguage = readAppLanguage() ?? "en"): string {
  const t = paySlipWords(language);
  const cur = esc(slip.currency || "MMK");
  const row = (label: string, amount: bigint, extra = "") =>
    `<div class="row"><span>${esc(label)}</span><b class="${extra}">${money(amount)} ${cur}</b></div>`;
  const gross = grossBasePay(slip.basic, slip.attendanceBonus);
  const logo = slip.shopLogo ? `<img class="slip-logo" src="${esc(slip.shopLogo)}" alt=""/>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(t.title)}</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  body { width: 70mm; margin: 0 auto; padding: 2mm 1mm; box-sizing: border-box; overflow-wrap: anywhere; font-family: Arial, 'Pyidaungsu', 'Myanmar Text', sans-serif; color: #111; font-size: 12px; background: #fff; }
  .slip-logo { display: block; max-width: 64mm; height: 16mm; object-fit: contain; margin: 0 auto 4px; }
  @media print { .slip-logo { filter: grayscale(1) contrast(1.8); } .slip-logo[src^="data:image/png"] { filter: grayscale(1) brightness(0); } }
  h1 { font-size: 16px; text-align: center; margin: 0; }
  h2 { font-size: 13px; text-align: center; margin: 2px 0 8px; font-weight: 600; }
  .who { text-align: center; margin: 0 0 8px; }
  .row { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
  .net { margin-top: 6px; padding-top: 6px; border-top: 2px solid #111; font-size: 18px; font-weight: 800; }
  .net b { font-size: 20px; }
  h3 { font-size: 12px; margin: 12px 0 4px; border-top: 1px dashed #777; padding-top: 6px; }
</style></head><body>
${logo}
<h1>${esc(slip.shopName || "Shop")}</h1>
${[slip.shopPhone, slip.shopAddress].filter(Boolean).length ? `<p class="who" style="margin-bottom:2px">${esc([slip.shopPhone, slip.shopAddress].filter(Boolean).join(" · "))}</p>` : ""}
<h2>${esc(t.title)}</h2>
<p class="who"><b>${esc(slip.staffName)}</b><br/>${esc(slipMonthLabel(slip.month, language))}</p>
${row(t.basic, slip.basic)}
${row(t.attendance, slip.attendanceBonus)}
${row(t.gross, gross)}
<div class="row"><span>${esc(t.absentDays)}</span><b>${slip.absentDays}</b></div>
${row(t.absence, -slip.absentDeduction)}
${row(t.otherBonus, slip.otherBonus)}
${row(t.advance, -slip.advance)}
${slip.commission !== 0n ? row(t.commission, slip.commission) : ""}
${slip.otherDeduction !== 0n ? row(t.otherDeduction, -slip.otherDeduction) : ""}
${slip.deposit !== 0n ? row(t.deposit, -slip.deposit) : ""}
<div class="row net"><span>${esc(t.net)}</span><b>${money(slip.net)} ${cur}</b></div>
<h3>${esc(t.fund)}</h3>
${row(t.previous, slip.guarantee.previous)}
${row(t.thisMonth, slip.guarantee.currentMonth)}
${row(t.withdrawn, -slip.guarantee.withdrawn)}
${row(t.remaining, slip.guarantee.remaining)}
<script>window.onload=function(){window.print();}<\/script>
</body></html>`;
}
