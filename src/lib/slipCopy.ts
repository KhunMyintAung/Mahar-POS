/** Words for slips that are not the sale receipt or the repair voucher. */

import type { AppLanguage } from "@/lib/currency";

export interface PaySlipWords {
  title: string;
  basic: string;
  attendance: string;
  gross: string;
  absentDays: string;
  absence: string;
  otherBonus: string;
  advance: string;
  commission: string;
  otherDeduction: string;
  deposit: string;
  net: string;
  fund: string;
  previous: string;
  thisMonth: string;
  withdrawn: string;
  remaining: string;
}

export interface PurchaseWords {
  title: string;
  cancelled: string;
  paid: string;
  partPaid: string;
  credit: string;
  voucher: string;
  date: string;
  supplier: string;
  reference: string;
  recordedBy: string;
  item: string;
  qty: string;
  cost: string;
  amount: string;
  subtotal: string;
  discount: string;
  total: string;
  paidAt: string;
  paidSince: string;
  stillOwed: string;
  status: string;
  receivedBy: string;
  foc: string;
}

export interface WarrantyWords {
  title: string;
  voucher: string;
  date: string;
  customer: string;
  price: string;
  note: string;
  until: string;
  seller: string;
  buyer: string;
}

const PAY: Record<AppLanguage, PaySlipWords> = {
  en: {
    title: "Pay slip", basic: "Basic salary", attendance: "Attendance bonus", gross: "Gross base pay",
    absentDays: "Absent days", absence: "Absence deduction", otherBonus: "Other bonus", advance: "Advance",
    commission: "Commission", otherDeduction: "Other deduction", deposit: "Deposit kept", net: "Net salary",
    fund: "Deposit / Guarantee fund", previous: "Previous balance", thisMonth: "This month",
    withdrawn: "Withdrawn", remaining: "Remaining balance",
  },
  mm: {
    title: "လစာစလစ်", basic: "အခြေခံလစာ", attendance: "ခွင့်မယူ ဘောနပ်", gross: "အခြေခံလစာ + ဘောနပ်",
    absentDays: "ပျက်ရက်", absence: "ပျက်ရက် ဖြတ်ငွေ", otherBonus: "အခြားဆုကြေး", advance: "ကြိုတင်ငွေ",
    commission: "ကော်မရှင်", otherDeduction: "အခြားဖြတ်ငွေ", deposit: "စုငွေ ဖြတ်", net: "အသားတင် လစာ",
    fund: "စုငွေ လက်ကျန်", previous: "ယခင်လ ကျန်ငွေ", thisMonth: "ယခုလ ဖြတ်",
    withdrawn: "ထုတ်ယူငွေ", remaining: "စုငွေ လက်ကျန် စုစုပေါင်း",
  },
  th: {
    title: "สลิปเงินเดือน", basic: "เงินเดือนพื้นฐาน", attendance: "โบนัสไม่ลา", gross: "ฐานรวมโบนัสไม่ลา",
    absentDays: "วันขาด", absence: "หักวันขาด", otherBonus: "โบนัสอื่น", advance: "เงินเบิก",
    commission: "ค่าคอมมิชชัน", otherDeduction: "หักอื่น ๆ", deposit: "เงินประกันที่หัก", net: "เงินเดือนสุทธิ",
    fund: "เงินประกัน", previous: "ยอดยกมา", thisMonth: "เดือนนี้",
    withdrawn: "ถอนแล้ว", remaining: "คงเหลือ",
  },
};

const PURCHASE: Record<AppLanguage, PurchaseWords> = {
  en: {
    title: "Purchase Voucher", cancelled: "Cancelled", paid: "Paid", partPaid: "Part paid", credit: "Credit",
    voucher: "Voucher", date: "Date", supplier: "Supplier", reference: "Reference", recordedBy: "Recorded by",
    item: "Item", qty: "Qty", cost: "Cost", amount: "Amount", subtotal: "Subtotal", discount: "Discount",
    total: "Total", paidAt: "Paid", paidSince: "Paid to supplier since", stillOwed: "Credit (still owed)",
    status: "Status", receivedBy: "Received by", foc: "FOC",
  },
  mm: {
    title: "အဝယ် ဘောက်ချာ", cancelled: "ပယ်ဖျက်ပြီး", paid: "ပေးချေပြီး", partPaid: "တစ်စိတ်တစ်ပိုင်း ပေးပြီး", credit: "အကြွေး",
    voucher: "ဘောက်ချာ", date: "ရက်စွဲ", supplier: "ကုန်သွင်းသူ", reference: "ကိုးကားချက်", recordedBy: "မှတ်တမ်းတင်သူ",
    item: "ပစ္စည်း", qty: "အရေအတွက်", cost: "ဝယ်ဈေး", amount: "ငွေပမာဏ", subtotal: "စုစုပေါင်းခွဲ", discount: "လျှော့ဈေး",
    total: "စုစုပေါင်း", paidAt: "ပေးချေပြီး", paidSince: "ကုန်သွင်းသူကို နောက်မှပေးငွေ", stillOwed: "ကျန်အကြွေး",
    status: "အခြေအနေ", receivedBy: "လက်ခံသူ", foc: "အခမဲ့",
  },
  th: {
    title: "ใบรับซื้อ", cancelled: "ยกเลิก", paid: "ชำระแล้ว", partPaid: "ชำระบางส่วน", credit: "ค้างชำระ",
    voucher: "เลขที่", date: "วันที่", supplier: "ผู้ขาย", reference: "อ้างอิง", recordedBy: "ผู้บันทึก",
    item: "รายการ", qty: "จำนวน", cost: "ต้นทุน", amount: "รวม", subtotal: "รวมย่อย", discount: "ส่วนลด",
    total: "ยอดรวม", paidAt: "ชำระแล้ว", paidSince: "จ่ายผู้ขายภายหลัง", stillOwed: "ยังค้างชำระ",
    status: "สถานะ", receivedBy: "ผู้รับ", foc: "ฟรี",
  },
};

const WARRANTY: Record<AppLanguage, WarrantyWords> = {
  en: {
    title: "Warranty card", voucher: "Voucher", date: "Date", customer: "Customer", price: "Price",
    note: "Note", until: "until", seller: "Seller", buyer: "Buyer",
  },
  mm: {
    title: "အာမခံကတ်", voucher: "ဘောက်ချာ", date: "ရက်စွဲ", customer: "ဖောက်သည်", price: "ဈေးနှုန်း",
    note: "မှတ်ချက်", until: "ထိ", seller: "ရောင်းသူ", buyer: "ဝယ်သူ",
  },
  th: {
    title: "บัตรรับประกัน", voucher: "เลขที่", date: "วันที่", customer: "ลูกค้า", price: "ราคา",
    note: "หมายเหตุ", until: "ถึง", seller: "ผู้ขาย", buyer: "ผู้ซื้อ",
  },
};

export function paySlipWords(language: AppLanguage): PaySlipWords {
  return PAY[language];
}

export function purchaseWords(language: AppLanguage): PurchaseWords {
  return PURCHASE[language];
}

export function warrantyWords(language: AppLanguage): WarrantyWords {
  return WARRANTY[language];
}

const MM_MONTHS = ["ဇန်နဝါရီ", "ဖေဖော်ဝါရီ", "မတ်", "ဧပြီ", "မေ", "ဇွန်", "ဇူလိုင်", "ဩဂုတ်", "စက်တင်ဘာ", "အောက်တိုဘာ", "နိုဝင်ဘာ", "ဒီဇင်ဘာ"];
const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

/** "November 2026" in the slip language. The month is not left in English on a Myanmar slip. */
export function slipMonthLabel(month: string, language: AppLanguage): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  if (language === "mm") return `${MM_MONTHS[m - 1]} ${y}`;
  if (language === "th") return `${TH_MONTHS[m - 1]} ${y}`;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
}
