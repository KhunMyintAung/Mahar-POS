// Mapping for the owner's partner-repair Google Sheet workflow into workspace jobs.
// Sheet columns: date | voucher | owner | model | part | status | cost | collected |
// note | customerPrice | technician | pickup | payment. Statuses in the sheet carry
// emoji markers; they are stripped here and never stored.

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;

export function stripEmoji(value) {
  return String(value ?? "").replace(EMOJI, "").replace(/\s+/g, " ").trim();
}

/** "10/12/2026", "10/12/2026 09:25:00 am", "2026-12-10" -> ISO datetime (+06:30), or null. */
export function parseSheetDate(value) {
  const text = stripEmoji(value);
  if (!text) return null;
  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  let y, mo, d, h = 0, mi = 0, sec = 0;
  if (m) {
    [, y, mo, d, h = 0, mi = 0, sec = 0] = m;
  } else {
    m = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i);
    if (!m) return null;
    [, d, mo, y, h = 0, mi = 0, sec = 0] = m;
    const ap = (m[7] ?? "").toLowerCase();
    h = Number(h);
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
  }
  const pad = (n) => String(Number(n)).padStart(2, "0");
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(sec)}+06:30`;
}

/** First amount in a cell ("250000 ကျမယ်" -> { amount: "250000", rest: "ကျမယ်" }). */
export function parseSheetAmount(value) {
  const text = stripEmoji(value).replace(/,/g, "");
  const m = text.match(/\d+(?:\.\d{1,2})?/);
  if (!m) return { amount: "", rest: text };
  const rest = (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
  return { amount: m[0].replace(/\.0+$/, ""), rest };
}

export function mapSheetStatus(value) {
  const text = stripEmoji(value);
  if (text.includes("ပြင်ပြီး")) return "DONE";
  if (text.includes("ပြင်မရ")) return "CANNOT_REPAIR";
  if (text.includes("ပြင်ဆင်နေဆဲ") || text.includes("ပြင်နေဆဲ")) return "IN_PROGRESS";
  // ပြင်ရန် (queued to repair) and blanks: accepted, not started yet.
  return "READY_TO_START";
}

export function isCollected(value) {
  const text = stripEmoji(value);
  return text.includes("ယူပြီး") && !text.includes("မယူရသေး");
}

/** Payment cell: "Paid 1628000 1/12/26" -> paid note; "မရှင်းရသေး" / blank -> null. */
export function parseSheetPayment(value) {
  const text = stripEmoji(value);
  if (!text || text.includes("မရှင်းရသေး")) return null;
  if (/paid|ရှင်းပြီး/i.test(text)) return text;
  return null;
}

function partnerPrefix(partner) {
  const letters = String(partner).replace(/[^A-Za-z]/g, "").toUpperCase();
  return letters.slice(0, 2) || "PR";
}

/**
 * input: [{ partner, rows: [{date,voucher,owner,model,part,status,cost,collected,
 *   note,customerPrice,technician,pickup,payment}] }]
 * existingJobs: workspace jobs already stored (dedupe by voucher `no`).
 * Returns { jobs, partners, skipped } with only the new jobs.
 */
export function mapPartnerSheet(input, existingJobs = [], options = {}) {
  const seen = new Set(existingJobs.map((job) => job.no));
  const jobs = [];
  const partners = [];
  let skipped = 0;
  for (const group of input ?? []) {
    const partner = stripEmoji(group.partner);
    if (!partner) continue;
    if (!partners.includes(partner)) partners.push(partner);
    const prefix = partnerPrefix(partner);
    let seq = 0;
    for (const no of seen) {
      const m = String(no).match(new RegExp(`^${prefix}(\\d+)$`, "i"));
      if (m) seq = Math.max(seq, Number(m[1]));
    }
    for (const row of group.rows ?? []) {
      let no = stripEmoji(row.voucher);
      if (!no) no = `${prefix}${String(++seq).padStart(4, "0")}`;
      if (seen.has(no)) { skipped++; continue; }
      seen.add(no);
      const part = stripEmoji(row.part);
      const cost = parseSheetAmount(row.cost);
      const customer = parseSheetAmount(row.customerPrice);
      const receivedAt = parseSheetDate(row.date) ?? parseSheetDate(row.pickup) ?? options.now ?? new Date().toISOString();
      const pickupAt = parseSheetDate(row.pickup);
      const notes = [stripEmoji(row.note), customer.rest, cost.rest].filter(Boolean).join(" · ");
      const technician = stripEmoji(row.technician);
      const paidNote = parseSheetPayment(row.payment);
      jobs.push({
        no,
        shop: partner,
        model: stripEmoji(row.model) || "Unknown",
        owner: stripEmoji(row.owner),
        request: part || undefined,
        notes: notes || undefined,
        status: mapSheetStatus(row.status),
        work: part ? [{ id: `${no}-work-1`, name: part }] : [],
        parts: [],
        quote: cost.amount,
        customerPrice: customer.amount || undefined,
        approvalRequired: false,
        receivedAt,
        deliveredAt: isCollected(row.collected) ? (pickupAt ?? receivedAt) : undefined,
        paidNote: paidNote ?? undefined,
        technician: technician ? { id: technician.toLowerCase().replace(/\s+/g, "-").slice(0, 160), name: technician } : undefined,
      });
    }
  }
  return { jobs, partners, skipped };
}

/** Merge mapped jobs into a workspace object ({partners, jobs, ...}); returns a new object. */
export function mergeIntoWorkspace(workspace, mapped) {
  const partners = [...(workspace.partners ?? [])];
  for (const name of mapped.partners) {
    if (!partners.some((entry) => entry.name === name)) partners.push({ name, contact: "" });
  }
  return { ...workspace, partners, jobs: [...(workspace.jobs ?? []), ...mapped.jobs] };
}
