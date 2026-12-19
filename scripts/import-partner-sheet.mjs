#!/usr/bin/env node
// Import partner-repair rows exported from the Google Sheet workflow.
//
// Usage:
//   node scripts/import-partner-sheet.mjs rows.json [workspace.json] [--out merged.json]
//
// rows.json: [{ "partner": "AC", "rows": [{ "date": "08/12/2026", "voucher": "AC4647",
//   "owner": "...", "model": "Redmi Note 12 5g", "part": "No Power /Check",
//   "status": "ပြင်ပြီး", "cost": "18000", "collected": "ယူပြီး", "note": "",
//   "customerPrice": "", "technician": "", "pickup": "10/12/2026 11:20:26 am",
//   "payment": "မရှင်းရသေး" }] }]
//
// Without workspace.json it prints the mapped jobs JSON. With workspace.json it prints
// the merged workspace (existing vouchers are skipped, never duplicated). Paid rows get
// a paidNote only — no wallet ledger entries are created; settle real payments in the POS.
import { readFileSync, writeFileSync } from "node:fs";
import { mapPartnerSheet, mergeIntoWorkspace } from "./partner-sheet-import-lib.mjs";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const out = outIndex >= 0 ? args[outIndex + 1] : null;
const files = args.filter((arg, i) => arg !== "--out" && (outIndex < 0 || i !== outIndex + 1));
if (!files[0]) {
  console.error("Usage: node scripts/import-partner-sheet.mjs rows.json [workspace.json] [--out merged.json]");
  process.exit(1);
}
const input = JSON.parse(readFileSync(files[0], "utf8"));
const workspace = files[1] ? JSON.parse(readFileSync(files[1], "utf8")) : null;
const mapped = mapPartnerSheet(input, workspace?.jobs ?? []);
const result = workspace ? mergeIntoWorkspace(workspace, mapped) : mapped;
const json = JSON.stringify(result, null, 2);
if (out) writeFileSync(out, json + "\n");
else console.log(json);
console.error(`Imported ${mapped.jobs.length} job(s), skipped ${mapped.skipped} duplicate voucher(s).`);
