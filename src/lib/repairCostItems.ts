import { toMinor } from "@/lib/money";

/** One part or charge on a repair. `amount` is minor units, as a string, so the list can
 *  sit in JSON without rounding. */

export interface RepairCostItem {
  id: string;
  name: string;
  amount: string;
}

/** A line while it is being typed. `amount` is kyat, as the box shows it. */
export interface CostDraft {
  id: string;
  name: string;
  amount: string;
  /** Typed in this visit and not on the job yet. */
  pending?: boolean;
  /** The old single total, shown as one line until the job has real lines. Dropped once
   *  the server has itemised that total, so it is not added a second time. */
  synthetic?: boolean;
  /** A part picked from stock that has not left it yet: it goes out with Mark as paid. */
  itemId?: string;
}

const MAX_LINES = 40;

export function newCostItemId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Read a stored list. Anything that is not a named line with a whole-kyat amount is
 *  left out, rather than failing the job that carries it. */
export function parseRepairCostItems(raw: unknown): RepairCostItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RepairCostItem[] = [];
  for (const row of raw) {
    if (out.length >= MAX_LINES) break;
    if (!row || typeof row !== "object") continue;
    const rec = row as { id?: unknown; name?: unknown; amount?: unknown };
    const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 120) : "";
    const amount = typeof rec.amount === "string" || typeof rec.amount === "number" ? String(rec.amount).trim() : "";
    if (!name || !/^\d+$/.test(amount)) continue;
    let id = typeof rec.id === "string" ? rec.id.trim().slice(0, 40) : "";
    if (!id || seen.has(id)) id = newCostItemId();
    seen.add(id);
    out.push({ id, name, amount });
  }
  return out;
}

export function sumCostItems(items: readonly RepairCostItem[]): bigint {
  return items.reduce((total, item) => total + BigInt(item.amount), 0n);
}

/** Minor units as the amount box shows them ("1500", or "1500.50" when there are pyas). */
export function minorToInput(minor: string | bigint): string {
  const value = typeof minor === "bigint" ? minor : BigInt(minor);
  const whole = value / 100n;
  const frac = value % 100n;
  return frac === 0n ? whole.toString() : `${whole}.${frac.toString().padStart(2, "0")}`;
}

function toDraft(item: RepairCostItem): CostDraft {
  return { id: item.id, name: item.name, amount: minorToInput(item.amount) };
}

/** What the cost form opens with. A job that only has the old single total shows that
 *  total as one line, so it is still there to edit and is not replaced by the next part. */
export function linesFromJob(raw: unknown, legacyPartsCost: string | bigint | null | undefined): CostDraft[] {
  const items = parseRepairCostItems(raw);
  if (items.length > 0) return items.map(toDraft);
  let minor = 0n;
  try {
    minor = typeof legacyPartsCost === "bigint" ? legacyPartsCost : BigInt(legacyPartsCost || 0);
  } catch {
    minor = 0n;
  }
  if (minor > 0n) {
    return [{ id: newCostItemId(), name: "Parts", amount: minorToInput(minor), pending: true, synthetic: true }];
  }
  return [];
}

/** After a part is taken from stock, the job's stored lines replace the form's copy of
 *  them. Lines typed in this visit stay. The stand-in "Parts" line does not, because the
 *  stored list already includes that total. */
export function mergeServerLines(server: readonly RepairCostItem[], local: readonly CostDraft[]): CostDraft[] {
  if (server.length === 0) return [...local];
  const extras = local.filter((line) => line.pending && !line.synthetic && (line.name.trim() || line.amount.trim()));
  return [...server.map(toDraft), ...extras];
}

/** What is wrong with the form, or "" when it can be saved. A blank row is ignored. */
export function costLineError(lines: readonly CostDraft[]): string {
  const filled = lines.filter((line) => line.name.trim() || line.amount.replace(/,/g, "").trim());
  if (filled.length > MAX_LINES) return "Too many cost items";
  for (const line of filled) {
    const amount = line.amount.replace(/,/g, "").trim();
    if (!line.name.trim()) return "Name each cost item";
    if (!/^\d+(\.\d+)?$/.test(amount)) return "Enter an amount for each cost item";
  }
  return "";
}

/** The lines to send. Blank rows are left out. Every filled row is kept: the payload is
 *  the whole list, never only the last line. */
export function costItemsPayload(lines: readonly CostDraft[]): { id: string; name: string; amount: string }[] {
  const out: { id: string; name: string; amount: string }[] = [];
  for (const line of lines) {
    const name = line.name.trim();
    const amount = line.amount.replace(/,/g, "").trim();
    if (!name || !/^\d+(\.\d+)?$/.test(amount)) continue;
    out.push({ id: line.id, name, amount });
    if (out.length >= MAX_LINES) break;
  }
  return out;
}

/** Store what the form sent. Amounts become minor units. Two lines are two lines. */
export function normalizeCostItems(items: readonly { id?: string; name: string; amount: string }[]): RepairCostItem[] {
  const seen = new Set<string>();
  return items.slice(0, MAX_LINES).map((item) => {
    let id = item.id?.trim().slice(0, 40) || "";
    if (!id || seen.has(id)) id = newCostItemId();
    seen.add(id);
    return { id, name: item.name.trim().slice(0, 120), amount: toMinor(item.amount).toString() };
  });
}

export function linesTotalMinor(lines: readonly CostDraft[]): bigint {
  return sumCostItems(normalizeCostItems(costItemsPayload(lines)));
}

/** The stock parts on the form, one entry per item, for Mark as paid to take out. */
export function pickedParts(lines: readonly CostDraft[]): { itemId: string; quantity: number }[] {
  const counts = new Map<string, number>();
  for (const line of lines) if (line.itemId) counts.set(line.itemId, (counts.get(line.itemId) ?? 0) + 1);
  return [...counts].map(([itemId, quantity]) => ({ itemId, quantity }));
}

/** A part taken from stock, or put back, folded into the lines the job already has.
 *  Adding appends one line for that take. It does not replace the list with the new part.
 *  A job that only had a single total grows a "Parts" line first, so that total stays
 *  beside the new part. */
export function applyStockCost(
  existing: unknown,
  legacyPartsCost: bigint,
  change: { name: string; unitAmount: bigint; count: number; direction: "add" | "remove" },
): { items: RepairCostItem[]; partsCost: bigint } {
  let items = parseRepairCostItems(existing);
  if (items.length === 0 && legacyPartsCost > 0n) {
    items = [{ id: newCostItemId(), name: "Parts", amount: legacyPartsCost.toString() }];
  }
  const name = change.name.trim().slice(0, 120) || "Part";
  const unit = change.unitAmount > 0n ? change.unitAmount : 0n;
  const count = Math.max(0, Math.min(999, Math.trunc(change.count)));
  if (count === 0) return { items, partsCost: sumCostItems(items) };
  const total = unit * BigInt(count);
  const lineName = count > 1 ? `${name} × ${count}`.slice(0, 120) : name;
  if (change.direction === "add") {
    items = [...items, { id: newCostItemId(), name: lineName, amount: total.toString() }];
  } else {
    items = subtractCost(items, name, lineName, unit, total, count);
  }
  return { items, partsCost: sumCostItems(items) };
}

function lastIndex(items: RepairCostItem[], name: string, amount: bigint): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].name === name && BigInt(items[i].amount) === amount) return i;
  }
  return -1;
}

/** Take the cost back off. A line written for this exact take goes first; otherwise the
 *  same number of single lines; whatever is still left comes off the end of the list. */
function subtractCost(
  items: RepairCostItem[], name: string, lineName: string, unit: bigint, total: bigint, count: number,
): RepairCostItem[] {
  const bulk = lineName === name ? -1 : lastIndex(items, lineName, total);
  if (bulk >= 0) return items.filter((_, i) => i !== bulk);
  let next = items;
  let removed = 0;
  for (let n = 0; n < count; n++) {
    const at = lastIndex(next, name, unit);
    if (at < 0) break;
    next = next.filter((_, i) => i !== at);
    removed++;
  }
  return subtractFromEnd(next, total - unit * BigInt(removed));
}

function subtractFromEnd(items: RepairCostItem[], amount: bigint): RepairCostItem[] {
  let left = amount;
  const next = items.map((item) => ({ ...item }));
  for (let i = next.length - 1; i >= 0 && left > 0n; i--) {
    const have = BigInt(next[i].amount);
    if (have <= 0n) continue;
    const take = have < left ? have : left;
    left -= take;
    const remain = have - take;
    if (remain === 0n) next.splice(i, 1);
    else next[i] = { ...next[i], amount: remain.toString() };
  }
  return next;
}
