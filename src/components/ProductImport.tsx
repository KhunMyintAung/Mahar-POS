"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { api } from "@/lib/client";
import { Button, Card, Modal, Table, useToast } from "@/components/ui";
import { csvTemplateFor } from "@/lib/productCsv";
import { useAuth } from "@/components/AppShell";

interface Planned {
  row: number;
  name: string;
  sku: string;
  action: "CREATE" | "UPDATE";
  sellingPrice: string;
  currentStock: number;
  quantity: number;
}
interface Rejected {
  row: number;
  raw: string;
  reason: string;
}
interface Preview {
  willCreate: number;
  willUpdate: number;
  planned: Planned[];
  rejected: Rejected[];
  unknownColumns: string[];
  /** Categories read under another spelling, and ones that will be made. */
  categories?: { file: string; to: string; isNew: boolean }[];
}

/** Import products from a CSV, showing what will happen before anything is written. */
export function ProductImport({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { push } = useToast();
  const { me, defaultBranchId } = useAuth();

  function reset() {
    setCsv("");
    setFileName("");
    setPreview(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function readFile(file: File) {
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    setPreview(null);
    // Straight to the preview: choosing the file is the whole of the user's intent, and
    // making them press a second button to see what it contains helps nobody.
    await run(text, false);
  }

  async function run(text: string, commit: boolean) {
    setBusy(true);
    try {
      const result = await api<Preview & { created?: number; updated?: number }>(
        "/api/v1/items/import",
        // Stock goes into the branch the person is working in.
        { method: "POST", body: { csv: text, commit, branchId: defaultBranchId || undefined } }
      );
      if (commit) {
        push(`Imported — ${result.created ?? 0} new, ${result.updated ?? 0} updated`);
        onClose();
        reset();
        onDone();
      } else {
        setPreview(result);
      }
    } catch (error) {
      push(error instanceof Error ? error.message : "Import failed", "error");
    } finally {
      setBusy(false);
    }
  }

  function downloadTemplate() {
    const template = csvTemplateFor(me?.modules.category);
    // The BOM makes Excel read the file as UTF-8, so Myanmar names stay readable.
    const blob = new Blob(["﻿", template.csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = template.fileName;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
      <Modal
        open={open}
        onClose={() => { onClose(); reset(); }}
        title="Import products from a CSV"
        wide
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readFile(file);
              }}
              className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-600 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white"
            />
            <Button variant="secondary" size="sm" onClick={downloadTemplate}>
              <Download size={15} className="mr-1 inline" />Template
            </Button>
          </div>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            Columns: name, sku, barcode, category, sub category, unit, cost, price, stock, min stock, expiry. Only
            the name is required — a SKU is made from the name when the column is empty, and a
            category or unit (pcs, box…) that does not exist yet is created; a new item with no
            unit gets pcs. Stock is the count on hand: it sets the stock to that number, and an
            empty stock cell leaves it as it is. Expiry is a best-before date (2026-12-31 or
            31/12/2026), empty for none.
          </p>

          {busy && !preview && <p className="text-sm text-gray-500 dark:text-zinc-400">Reading {fileName}…</p>}

          {preview && (
            <>
              <div className="grid grid-cols-3 gap-2 text-center">
                <Card className="py-2">
                  <div className="text-lg font-bold text-green-600 dark:text-emerald-400">{preview.willCreate}</div>
                  <div className="text-xs text-gray-500 dark:text-zinc-400">new</div>
                </Card>
                <Card className="py-2">
                  <div className="text-lg font-bold text-brand-600 dark:text-brand-400">{preview.willUpdate}</div>
                  <div className="text-xs text-gray-500 dark:text-zinc-400">updated</div>
                </Card>
                <Card className="py-2">
                  <div className={`text-lg font-bold ${preview.rejected.length ? "text-red-600 dark:text-red-400" : "text-gray-400 dark:text-zinc-500"}`}>
                    {preview.rejected.length}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-zinc-400">skipped</div>
                </Card>
              </div>

              {preview.unknownColumns.length > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                  These columns were not recognised and will be ignored:{" "}
                  <b>{preview.unknownColumns.join(", ")}</b>
                </p>
              )}

              {preview.categories && preview.categories.length > 0 && (
                <div className="rounded-lg border border-gray-200 px-3 py-2 text-xs dark:border-night-700">
                  <h3 className="mb-1 text-sm font-semibold">Categories</h3>
                  <ul className="space-y-0.5">
                    {preview.categories.map((c) => (
                      <li key={c.file}>
                        {c.file.toLowerCase() !== c.to.toLowerCase() ? (
                          <>
                            <span className="text-gray-500 dark:text-zinc-400 line-through">{c.file}</span>{" → "}<b>{c.to}</b>
                            {!c.isNew && <span className="text-gray-500 dark:text-zinc-400">{" (already on file)"}</span>}
                          </>
                        ) : (
                          <b>{c.to}</b>
                        )}
                        {c.isNew && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">new</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-gray-500 dark:text-zinc-400">A name spelled a little differently goes to the category you already have, so no second one is made.</p>
                </div>
              )}

              {preview.rejected.length > 0 && (
                <div>
                  <h3 className="mb-1 text-sm font-semibold text-red-600 dark:text-red-400">Rows that will be skipped</h3>
                  <div className="max-h-40 overflow-y-auto">
                    <Table headers={["Line", "Why", "Content"]} csv={false}>
                      {preview.rejected.map((row) => (
                        <tr key={row.row}>
                          <td className="px-3 py-1.5 tabular-nums">{row.row}</td>
                          <td className="px-3 py-1.5 text-red-600 dark:text-red-400">{row.reason}</td>
                          <td className="max-w-[16rem] truncate px-3 py-1.5 font-mono text-xs text-gray-500 dark:text-zinc-400">{row.raw}</td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                </div>
              )}

              {preview.planned.length > 0 && (
                <div>
                  <h3 className="mb-1 text-sm font-semibold">What will be saved</h3>
                  <div className="max-h-56 overflow-y-auto">
                    <Table headers={["Line", "Product", "SKU", "Price", "Stock", ""]} rightAlign={[3, 4]} csv={false}>
                      {preview.planned.map((row) => (
                        <tr key={row.row}>
                          <td className="px-3 py-1.5 tabular-nums text-gray-500 dark:text-zinc-400">{row.row}</td>
                          <td className="px-3 py-1.5">{row.name}</td>
                          <td className="px-3 py-1.5 font-mono text-xs text-gray-500 dark:text-zinc-400">{row.sku}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{row.sellingPrice || <span className="text-gray-400 dark:text-zinc-500">unchanged</span>}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {row.action === "UPDATE" && row.quantity !== row.currentStock ? (
                              <span><span className="text-gray-400 dark:text-zinc-500">{row.currentStock} → </span><b>{row.quantity}</b></span>
                            ) : row.quantity}
                          </td>
                          <td className="px-3 py-1.5">
                            <span className={`text-xs font-medium ${row.action === "CREATE" ? "text-green-600 dark:text-emerald-400" : "text-brand-600 dark:text-brand-400"}`}>
                              {row.action === "CREATE" ? "new" : "update"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" onClick={reset}>Choose another file</Button>
                <Button
                  onClick={() => void run(csv, true)}
                  disabled={busy || preview.planned.length === 0}
                >
                  {busy
                    ? "Saving…"
                    : `Import ${preview.planned.length} product${preview.planned.length === 1 ? "" : "s"}`}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>
  );
}
