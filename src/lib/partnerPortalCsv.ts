import { rowsToCsv } from "./csv";
import { businessDateOf } from "./dates";
import { minorToDecimalString } from "./money";
import { partnerPriceMargin, type PublicPartnerPortal } from "./partnerPortal";

/** Excel interprets some imported text cells as formulas even when CSV-quoted. */
function spreadsheetText(value: string) {
  return /^(?:[\s\uFEFF]*[=+@-]|[\t\r\n])/.test(value) ? "'" + value : value;
}

function money(value: string | bigint | undefined | null) {
  return value === undefined || value === null ? "" : minorToDecimalString(BigInt(value));
}

function day(at?: string) {
  return at ? businessDateOf(new Date(at)) : "";
}

export function partnerPortalCsv(portal: PublicPartnerPortal) {
  const settled = new Map(portal.receipts.flatMap((receipt) => receipt.lines.map((line) => [
    line.no, { receipt, received: line.amount },
  ] as const)));
  const { currency } = portal;
  return rowsToCsv([
    ["Partner", "အပ်ရက်", "Repair ID/Voucher", "ပိုင်ရှင်အမည်", "Phone Model", "ပြင်ဆင်မှုအပိုင်း", "အခြေအနေ",
      "လာယူရက်", `Mahar ပြင်ခ (${currency})`, `ဖောက်သည်ဈေး (${currency})`, `Partner အမြတ် (${currency})`,
      `ပေးရန်ကျန် (${currency})`, "ငွေရှင်းအခြေအနေ", "ငွေရှင်းစလစ်", "ငွေရှင်းရက်", `ရှင်းပြီးငွေ (${currency})`],
    ...portal.rows.map((row) => {
      const payment = settled.get(row.no);
      const margin = row.status === "ပြင်မရ" || row.status === "အတည်မပြု" ? null : partnerPriceMargin(row.customerPrice, row.fee);
      return [
        spreadsheetText(portal.partner), day(row.receivedAt), spreadsheetText(row.no), spreadsheetText(row.owner), spreadsheetText(row.model),
        spreadsheetText(row.work), spreadsheetText(row.status), day(row.deliveredAt), money(row.fee), money(row.customerPrice), money(margin),
        money(payment ? 0n : row.due), payment ? "ရှင်းပြီး" : row.due ? "မရှင်းရသေး" : "", payment ? spreadsheetText(payment.receipt.id) : "",
        day(payment?.receipt.paidAt), money(payment?.received),
      ];
    }),
    ...portal.requests.map((request) => [
      spreadsheetText(portal.partner), day(request.at), "", spreadsheetText(request.owner), spreadsheetText(request.model),
      spreadsheetText(request.issue), "လက်ခံစစ်ဆေးရန်", "", "", money(request.customerPrice), "", "", "", "", "", "",
    ]),
  ]);
}
