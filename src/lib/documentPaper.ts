/** Paper for a sale invoice (and a quotation, which uses the same sheet).
 *
 *  The receipt roll is 80mm. A5 is a cut sheet, 148mm by 210mm, and only the invoice
 *  uses it. The default is the roll.
 */

export const DOCUMENT_PAPERS = ["roll", "a5"] as const;
export type DocumentPaper = (typeof DOCUMENT_PAPERS)[number];

const KEY = "mahar.documentPaper";

export function parseDocumentPaper(value: string | null | undefined): DocumentPaper {
  return value === "a5" ? "a5" : "roll";
}

export function usesA5Sheet(paper: DocumentPaper): boolean {
  return paper === "a5";
}

export function getDocumentPaper(): DocumentPaper {
  if (typeof window === "undefined") return "roll";
  try {
    return parseDocumentPaper(window.localStorage.getItem(KEY));
  } catch {
    return "roll";
  }
}

export function setDocumentPaper(paper: DocumentPaper) {
  try {
    window.localStorage.setItem(KEY, paper);
  } catch {
    // A private window cannot keep it; invoices then stay on the roll.
  }
}

/** The A5 invoice form itself (see a5SaleReceipt.ts for the markup). Sizes are in
 *  container units against the 132mm content width inside the sheet's 8mm margins,
 *  so the on-screen preview — the same markup at whatever width the dialog gives it —
 *  keeps the print proportions exactly instead of reflowing into a different form. */
export function a5InvoiceCss(): string {
  return `
    .a5-sheet{container-type:inline-size;width:100%;max-width:132mm;margin:0 auto;background:#fff;color:#111}
    .a5-invoice{font-family:Arial,'Pyidaungsu','Myanmar Text',sans-serif;font-size:2.6cqw;line-height:1.35;color:#111;background:#fff;overflow-wrap:anywhere}
    .a5-header{text-align:center}
    .a5-logo{display:block;max-width:45cqw;max-height:11cqw;object-fit:contain;margin:0 auto 1cqw}
    .a5-shop{font-size:4.7cqw;font-weight:600;line-height:1.2;margin:0}
    .a5-shop-medium{font-size:4.1cqw}.a5-shop-long{font-size:3.6cqw}
    .a5-subtitle{font-size:3cqw;margin:.5cqw 0 0}
    .a5-contact{font-size:2.55cqw;margin:.3cqw 0 0}
    .a5-voucher{margin-top:3.4cqw;font-size:2.7cqw;font-weight:700}
    .a5-meta{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);column-gap:6cqw;margin-top:1.4cqw}
    .a5-meta-row{display:grid;grid-template-columns:13.5cqw 2.5cqw minmax(0,1fr);min-height:3.6cqw}
    .a5-meta-row b{font-weight:400;min-width:0}
    .a5-meta-right{text-align:right}
    .a5-meta-line{min-height:3.6cqw;white-space:nowrap}
    .a5-items{width:100%;table-layout:fixed;border-collapse:collapse;margin-top:2.4cqw}
    .a5-col-no{width:8%}.a5-col-particular{width:42%}.a5-col-qty{width:16%}.a5-col-price{width:17%}.a5-col-amount{width:17%}
    .a5-items th,.a5-items td{border:max(.2cqw,.5px) solid #444;padding:.9cqw 1cqw;vertical-align:top}
    .a5-items th{text-align:center;font-weight:600}
    .a5-c-no,.a5-c-qty{text-align:center}
    .a5-c-price,.a5-c-amount{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    .a5-c-particular small{display:block;margin-top:.5cqw;font-size:2.25cqw;color:#333}
    .a5-foot{display:flex;justify-content:space-between;align-items:flex-end;gap:6cqw;margin-top:2.4cqw}
    .a5-signature{white-space:nowrap;padding-bottom:.6cqw}
    .a5-sign-line{display:inline-block;width:30cqw;border-bottom:max(.2cqw,.5px) solid #111}
    .a5-totals{width:42%;flex:0 0 auto}
    .a5-total-row{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:4cqw;padding:.55cqw 0}
    .a5-total-row b{font-weight:400;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
    .a5-total-strong{font-weight:600}
    .a5-items tr,.a5-meta,.a5-foot{break-inside:avoid;page-break-inside:avoid}
  `;
}

/** Page for an A5 invoice: the 148mm × 210mm sheet with 8mm margins, leaving the
 *  132mm the form is drawn at. A row is kept together so a line is not cut across
 *  two sheets when a long basket runs past one page. */
export function a5PrintCss(): string {
  return `
    @page{size:148mm 210mm;margin:8mm}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff;color:#111}
    .a5-sheet{width:132mm;max-width:none}
    ${a5InvoiceCss()}
  `;
}
