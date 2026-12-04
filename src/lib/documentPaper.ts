/** Paper for a sale invoice (and a quotation, which uses the same sheet).
 *
 *  Kept apart from the 58mm / 80mm roll. The roll is the receipt printer. A5 is a cut sheet,
 *  148mm by 210mm, and only the invoice uses it. The default is the roll, so a shop that
 *  never picks A5 keeps the slip it already prints.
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

/** Page and type for an A5 invoice. Margins sit inside 148mm × 210mm, type stays small
 *  enough to wrap, and a row is kept together so a line is not cut across two sheets. */
export function a5PrintCss(): string {
  return `
    @page{size:148mm 210mm;margin:8mm}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff;color:#111}
    body{width:auto;max-width:100%;margin:0 auto;font-family:Arial,'Pyidaungsu','Myanmar Text',sans-serif;font-size:12px;line-height:1.35;overflow-wrap:anywhere}
    h1,h2,p{text-align:center;margin:2px 0}h1{font-size:16px}h2{font-size:13px}.muted{color:#555}.left{text-align:left}.right{text-align:right}.center{text-align:center}
    .meta{margin:6px 0;padding:4px 0;border-top:1px dashed #777;border-bottom:1px dashed #777}.meta div,.summary div{display:flex;justify-content:space-between;gap:10px;padding:1.5px 0}.meta span,.summary span{color:#444}
    table{width:100%;table-layout:fixed;border-collapse:collapse;margin-top:4px}th,td{padding:3px 2px;border-bottom:1px dashed #999;vertical-align:top;overflow-wrap:anywhere}th{text-align:left;font-size:11px}td small{display:block;color:#555;margin-top:2px}
    table.items .c-qty{width:10%}table.items .c-price,table.items .c-total{width:22%;white-space:nowrap}
    .summary{margin-top:6px}.grand{font-size:14px;font-weight:bold;border-top:2px solid #111;margin-top:3px;padding-top:4px}.footer{margin-top:8px;padding-top:5px;border-top:1px dashed #777;text-align:center}
    tr,.meta,.summary,.footer{break-inside:avoid;page-break-inside:avoid}
    @media print{
      html,body{font-size:11px}
      body{padding:0}
      h1{font-size:15px}
      table,th,td{font-size:11px}
      .grand{font-size:13px}
    }
  `;
}
