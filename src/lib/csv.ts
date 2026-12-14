import type { Cell, Sheet } from "./xlsx";

/** Read CSV records, including quoted commas, line breaks and doubled quotes. */
export function parseCsv(text: string, strict = false): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closedQuote = true; }
      else field += c;
    } else if (c === ",") {
      row.push(field); field = ""; closedQuote = false;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = ""; closedQuote = false;
    } else {
      if (strict && (closedQuote || (c === '"' && field))) throw new Error("Invalid CSV quoting");
      if (c === '"') quoted = true;
      else field += c;
    }
  }
  if (strict && quoted) throw new Error("Invalid CSV quoting");
  if (field || row.length || (strict && closedQuote)) { row.push(field); rows.push(row); }
  return rows;
}

/** A cell as CSV: quoted when it holds a comma, quote or line break, quotes doubled. */
function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The report's tables in one CSV file: each under its own name, a blank line between them.
 *  Starts with a byte-order mark so Excel opens the Myanmar text as UTF-8. */
export function buildCsv(sheets: Sheet[]): string {
  const blocks = sheets.map((sheet) =>
    [csvCell(sheet.name), ...sheet.rows.map((row) => row.map(csvCell).join(","))].join("\r\n")
  );
  return "﻿" + blocks.join("\r\n\r\n") + "\r\n";
}

/** One table as CSV text (with the byte-order mark, so Excel reads Myanmar text). */
export function rowsToCsv(rows: Cell[][]): string {
  return "﻿" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Saves CSV text as a file in the browser. */
export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
