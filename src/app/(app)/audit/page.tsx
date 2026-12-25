"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, Card, ConfirmDialog, Select, Spinner, Table, Empty, useToast } from "@/components/ui";
import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/components/AppShell";
import { loginMethod } from "@/lib/loginMethod";
import { deviceInfo } from "@/lib/deviceInfo";
import { undoOffer } from "@/lib/auditUndoOffer";

interface Log {
  id: string; action: string; module: string; resourceType?: string; resourceId?: string;
  before?: string; after?: string; reason?: string; ip?: string; userAgent?: string; createdAt: string;
  user?: { name: string; username: string };
}
interface Data { logs: Log[]; total: number; page: number; pageSize: number; undone?: string[] }

export default function AuditPage() {
  const [data, setData] = useState<Data | null>(null);
  const [page, setPage] = useState(1);
  const [moduleFilter, setModuleFilter] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [selectedUndo, setSelectedUndo] = useState("");
  const [undoing, setUndoing] = useState(false);
  const { push } = useToast();
  const { me } = useAuth();
  const owner = me?.user.roleName === "Owner";

  const load = useCallback(() => {
    const params = new URLSearchParams({ page: String(page) });
    if (moduleFilter) params.set("module", moduleFilter);
    api<Data>(`/api/v1/audit-logs?${params}`).then(setData).catch((e) => push(e.message, "error"));
  }, [page, moduleFilter, push]);
  useEffect(load, [load]);

  async function runUndo(id: string) {
    if (!owner || undoing) return;
    setUndoing(true);
    try {
      const r = await api<{ summary: string }>(`/api/v1/audit-logs/${id}/undo`, { method: "POST", body: { confirm: true } });
      push(r.summary || "Undone");
      setSelectedUndo("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setUndoing(false);
    }
  }

  if (!data) return <Spinner />;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const undone = new Set(data.undone);
  const reversible = owner ? data.logs.filter((log) => !undone.has(log.id) && undoOffer(log).can) : [];
  const selected = reversible.find((log) => log.id === selectedUndo);

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <PageHeader
        title={<>Audit Logs</>}
        lead={(
          <div className="w-44 max-w-full">
            <Select value={moduleFilter} onChange={(e) => { setModuleFilter(e.target.value); setPage(1); }} className="min-h-9! px-2.5 py-1 text-[13px] sm:min-h-9!">
              <option value="">All modules</option>
              {["auth", "wallet", "credit", "payable", "income_expense", "customer", "item", "stock", "sale", "purchase", "pawn", "daily_close", "users", "settings"].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </Select>
          </div>
        )}
      />

      {data.logs.length === 0 ? (
        <Card><Empty message="No audit entries" /></Card>
      ) : (
        <Table grid dense headers={["Time", "User", "Action", "Device / Browser", "IP", "Resource", "Reason", ""]}>
          {data.logs.map((l) => {
            const device = deviceInfo(l.userAgent);
            return (
            <tr key={l.id}>
              <td className="whitespace-nowrap px-2.5 py-1.5 text-xs tabular-nums text-gray-500 dark:text-zinc-400">{fmtDateTime(l.createdAt)}</td>
              <td className="px-2.5 py-1.5 text-xs">{l.user?.name ?? "—"}</td>
              <td className="px-2.5 py-1.5 text-xs">
                <span className="font-semibold">{l.action}</span>
                <span className="block text-[11px] text-gray-500 dark:text-zinc-400">{l.module}</span>
              </td>
              <td className="px-2.5 py-1.5 text-xs" title={l.userAgent ?? undefined}>
                {device ? (
                  <>
                    <span className="font-medium">{device.device}</span>
                    <span className="block text-[11px] text-gray-500 dark:text-zinc-400">
                      {[device.os, device.browser].filter(Boolean).join(" · ")}
                    </span>
                  </>
                ) : "—"}
              </td>
              <td className="whitespace-nowrap px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-gray-600 dark:text-zinc-300">
                {l.ip?.split(",")[0]?.trim() || "—"}
              </td>
              <td className="px-2.5 py-1.5 text-xs">{l.resourceType ?? loginMethod(l) ?? ""}</td>
              <td className="px-2.5 py-1.5 text-xs text-gray-500 dark:text-zinc-400">{l.reason ?? ""}</td>
              <td className="px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {(l.before || l.after) && (
                    <Button size="sm" variant="ghost" onClick={() => setExpanded(expanded === l.id ? null : l.id)}>
                      {expanded === l.id ? "Hide" : "Details"}
                    </Button>
                  )}
                </div>
                {expanded === l.id && l.action === "IMPORT" && l.module === "item" && l.after ? (
                  <ImportDetails after={l.after} />
                ) : expanded === l.id && (
                  <pre className="mt-1 max-w-[min(28rem,calc(100vw-3rem))] overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-gray-50 p-2 text-[11px] leading-relaxed dark:bg-night-800">
                    {l.before && `Before: ${l.before}\n`}
                    {l.after && `After: ${l.after}`}
                  </pre>
                )}
              </td>
            </tr>
            );
          })}
        </Table>
      )}

      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-zinc-400">Page {page} of {pages}</span>
          <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {owner && (
        <details className="rounded-lg border border-red-200 bg-white px-3 py-2 dark:border-red-500/30 dark:bg-night-850">
          <summary className="flex min-h-9 cursor-pointer items-center text-sm font-semibold text-red-700 dark:text-red-300">Danger zone — owner only</summary>
          {reversible.length ? (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <Select label="Audit entry to undo" value={selected?.id ?? ""} disabled={undoing} onChange={(event) => setSelectedUndo(event.target.value)}>
                  <option value="">Choose an audit entry</option>
                  {reversible.map((log) => (
                    <option key={log.id} value={log.id}>
                      {[fmtDateTime(log.createdAt), log.action, log.resourceType ?? log.module, log.resourceId?.slice(0, 8), log.user?.name, log.id.slice(0, 8)].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                </Select>
              </div>
              <Button variant="danger" disabled={!selected || undoing} onClick={() => { if (selected) setUndoId(selected.id); }}>Undo</Button>
            </div>
          ) : <p className="mt-2 text-xs text-gray-500 dark:text-zinc-400">No reversible actions on this page</p>}
          <ConfirmDialog
            open={!!undoId}
            danger
            title="Undo this action?"
            confirmLabel="Undo"
            message={<p>This puts back the stock, wallet and records that action changed. It is written to the audit log.</p>}
            onClose={() => setUndoId(null)}
            onConfirm={() => { if (undoId) void runUndo(undoId); }}
          />
        </details>
      )}
    </div>
  );
}

interface ImportAfter {
  created?: number; updated?: number; unchanged?: number; rejected?: number;
  newItems?: string[];
  changed?: { name: string; changes: { field: string; from: string; to: string }[] }[];
  newCategories?: string[];
}

/** An item import in words: how many were new, which items changed and how. Imports from
 *  before these were kept show the counts only. */
function ImportDetails({ after }: { after: string }) {
  let d: ImportAfter;
  try {
    d = JSON.parse(after) as ImportAfter;
  } catch {
    return <pre className="mt-1 max-w-[calc(100vw-3rem)] whitespace-pre-wrap break-all text-[11px]">{after}</pre>;
  }
  const value = (field: string, v: string) => (field === "price" || field === "cost" ? fmtMoney(v) : v);
  const fieldName: Record<string, string> = { price: "Price", cost: "Cost", stock: "Stock", category: "Category" };
  return (
    <div className="mt-1 max-w-[min(36rem,calc(100vw-3rem))] space-y-2 break-words rounded-lg bg-gray-50 p-2.5 text-xs leading-relaxed dark:bg-night-800">
      <p>
        <span>{`${d.created ?? 0} new item(s)`}</span>
        {" · "}<span>{`${d.updated ?? 0} already on the list`}</span>
        {d.unchanged !== undefined && <>{" · "}<span>{`${d.unchanged} not changed`}</span></>}
        {(d.rejected ?? 0) > 0 && <>{" · "}<span className="text-red-600 dark:text-red-400">{`${d.rejected} row(s) skipped`}</span></>}
      </p>
      {d.newCategories && d.newCategories.length > 0 && (
        <p><span className="font-semibold">New categories</span>: {d.newCategories.join(", ")}</p>
      )}
      {d.changed && d.changed.length > 0 && (
        <div>
          <p className="font-semibold">Changed</p>
          <ul className="space-y-0.5">
            {d.changed.map((c, i) => (
              <li key={i}>
                {c.name}:{" "}
                {c.changes.map((x, j) => (
                  <span key={j} className="mr-2 text-gray-600 dark:text-zinc-300">
                    <span>{fieldName[x.field] ?? x.field}</span> {value(x.field, x.from)} → <b>{value(x.field, x.to)}</b>
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.newItems && d.newItems.length > 0 && (
        <div>
          <p className="font-semibold">New items</p>
          <p className="text-gray-600 dark:text-zinc-300">{d.newItems.join(", ")}</p>
        </div>
      )}
      {d.newItems === undefined && (d.updated ?? 0) > 0 && (
        <p className="text-gray-500 dark:text-zinc-400">This import was before item-by-item details were kept, so only the counts are known. Items already on the list are updated, not added again.</p>
      )}
      {d.unchanged !== undefined && (d.updated ?? 0) > 0 && d.unchanged === d.updated && (d.created ?? 0) === 0 && (
        <p className="text-gray-500 dark:text-zinc-400">The same file again: nothing changed.</p>
      )}
    </div>
  );
}
