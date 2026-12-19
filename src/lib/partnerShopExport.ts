import { z } from "zod";
import { isValidBusinessDate } from "./dates";
import { minorToDecimalString } from "./money";
import type { Sheet } from "./xlsx";

const field = z.string().max(2000);
const day = z.string().refine(isValidBusinessDate);
const minor = z.string().regex(/^\d{1,30}$/);
export const partnerExportSchema = z.object({
  partner: field.min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  jobs: z.array(z.object({
    received: day, no: field, owner: field, model: field, work: field, status: field,
    fee: minor.nullable(), delivered: day.optional(), technician: field, paymentStatus: field,
    customerPrice: minor.nullable().optional(), collected: field.optional(),
    receipt: field, settled: day.optional(), receivedAmount: minor.nullable(), notes: field, returnOf: field,
  })).max(5000),
  settlements: z.array(z.object({
    paidAt: day, no: field, vouchers: field, wallet: field, amount: minor,
  })).max(5000),
});

export type PartnerExport = z.infer<typeof partnerExportSchema>;

function excelAmount(value: string | null) {
  if (value === null) return null;
  const amount = BigInt(value);
  // Excel preserves up to 15 significant digits.
  return amount < 1_000_000_000_000_000n ? Number(amount) / 100 : minorToDecimalString(amount);
}

export function partnerShopSheets(data: PartnerExport): Sheet[] {
  const tableOptions = { blueHeader: true, decimalNumbers: true, autoFilter: true };
  return [
    {
      ...tableOptions,
      name: data.partner,
      dateColumns: [0, 7, 13],
      rows: [
        ["အပ်ရက်", "Repair ID/Voucher", "ပိုင်ရှင်အမည်", "Phone Model", "ပြင်ဆင်မှုအပိုင်း", "ပြုပြင်မှုအခြေအနေ",
          `ကုန်ကျစရိတ် (${data.currency})`, "လာယူရက်", "ယူပြီး အခြေအနေ", `Customer ဈေး (${data.currency})`, "ဆရာအမည်",
          "ငွေရှင်းအခြေအနေ", "ငွေရှင်းစလစ်", "ငွေရှင်းရက်", `လက်ခံငွေ (${data.currency})`, "မှတ်ချက်", "မူလဘောင်ချာ"],
        ...data.jobs.map((job) => [
          job.received, job.no, job.owner, job.model, job.work, job.status, excelAmount(job.fee), job.delivered,
          job.collected ?? "", excelAmount(job.customerPrice ?? null), job.technician, job.paymentStatus, job.receipt,
          job.settled, excelAmount(job.receivedAmount), job.notes, job.returnOf,
        ]),
      ],
    },
    {
      ...tableOptions,
      name: "ငွေရှင်းမှတ်တမ်း",
      dateColumns: [0],
      rows: [
        ["ငွေရှင်းရက်", "ငွေရှင်းစလစ်", "ရွေးထားသော ဘောင်ချာများ", "Wallet", `လက်ခံငွေ (${data.currency})`],
        ...data.settlements.map((payment) => [
          payment.paidAt, payment.no, payment.vouchers, payment.wallet, excelAmount(payment.amount),
        ]),
      ],
    },
  ];
}
