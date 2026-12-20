/** The words on a sale receipt. They follow the language the app is showing
 *  (Myanmar, English or Thai), so a slip is not half in one language and half in another.
 */

import type { AppLanguage } from "@/lib/currency";

export interface ReceiptText {
  title: string;
  invoice: string;
  date: string;
  cashier: string;
  item: string;
  qty: string;
  price: string;
  /** The column of line totals. */
  amount: string;
  subtotal: string;
  discount: string;
  /** The grand total. */
  total: string;
  paid: string;
  change: string;
  owing: string;
  customer: string;
  walkIn: string;
  thanks: string;
  /** "(until 12 Nov 2027)" after a warranty. */
  until: string;
  note: string;
  foc: string;
}

const EN: ReceiptText = {
  title: "Sale Receipt",
  invoice: "Invoice",
  date: "Date",
  cashier: "Cashier",
  item: "Item",
  qty: "Qty",
  price: "Price",
  amount: "Total",
  subtotal: "Subtotal",
  discount: "Discount",
  total: "Total",
  paid: "Paid",
  change: "Change",
  owing: "Owing",
  customer: "Customer",
  walkIn: "Walk-in Customer",
  thanks: "Thank you.",
  until: "until",
  note: "Note",
  foc: "FOC",
};

const MM: ReceiptText = {
  title: "အရောင်း ပြေစာ",
  invoice: "ဘောက်ချာ",
  date: "ရက်စွဲ",
  cashier: "ငွေကိုင်",
  item: "ပစ္စည်း",
  qty: "အရေအတွက်",
  price: "ဈေးနှုန်း",
  amount: "ငွေပမာဏ",
  subtotal: "စုစုပေါင်းခွဲ",
  discount: "လျှော့ဈေး",
  total: "စုစုပေါင်း",
  paid: "ပေးချေပြီး",
  change: "အကြွေ",
  owing: "ကျန်ငွေ",
  customer: "ဖောက်သည်",
  walkIn: "လမ်းလျှောက် ဖောက်သည်",
  thanks: "ကျေးဇူးတင်ပါသည်။",
  until: "ထိ",
  note: "မှတ်ချက်",
  foc: "အခမဲ့",
};

const TH: ReceiptText = {
  title: "ใบเสร็จรับเงิน",
  invoice: "เลขที่",
  date: "วันที่",
  cashier: "พนักงานขาย",
  item: "รายการ",
  qty: "จำนวน",
  price: "ราคา",
  amount: "รวม",
  subtotal: "รวมย่อย",
  discount: "ส่วนลด",
  total: "ยอดรวม",
  paid: "ชำระแล้ว",
  change: "เงินทอน",
  owing: "ค้างชำระ",
  customer: "ลูกค้า",
  walkIn: "ลูกค้าทั่วไป",
  thanks: "ขอบคุณที่ใช้บริการ",
  until: "ถึง",
  note: "หมายเหตุ",
  foc: "ฟรี",
};

/** The slip text is already the app language, for every shop currency, so the page-wide
 *  language pass must leave it. */
export function receiptHasOwnLanguage(currency?: string | null): boolean {
  return !currency || currency.length > 0;
}

/** The tax line's label on a slip: "{name} {rate}%", with "(ပါပြီး)" (already included)
 *  after it when the prices already contain the tax. The name is the shop's own word
 *  from Settings (အခွန်, VAT…); အခွန် when the sale carries none. */
export function taxReceiptLabel(
  taxName?: string | null,
  taxRate?: number | null,
  taxMode?: "EXCLUSIVE" | "INCLUSIVE" | null,
): string {
  const name = taxName?.trim() || "အခွန်";
  const rate = taxRate ? ` ${Number(taxRate.toFixed(2))}%` : "";
  return `${name}${rate}${taxMode === "INCLUSIVE" ? " (ပါပြီး)" : ""}`;
}

export function receiptText(language: AppLanguage = "en"): ReceiptText {
  if (language === "mm") return MM;
  if (language === "th") return TH;
  return EN;
}
