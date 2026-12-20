/** Premium Telegram message formatting.
 *
 *  Every bot message goes out as Telegram HTML in one house style: a bold title,
 *  a divider, then each section in its own box (a blockquote), with "label: value"
 *  lines keeping the label quiet and the value bold. Money tables (the daily
 *  report, logs) sit in a monospace <pre> block so amounts line up in a column.
 *
 *  Templates elsewhere stay plain text — readable in a push notification, a
 *  preview, or the conversation log — and premiumText() dresses them up at the
 *  send boundary in telegram.ts. A template that already carries this markup
 *  (the daily report) is passed through untouched.
 */

export const TG_DIVIDER = "━━━━━━━━━━━━━━━";

/** Escape text for Telegram HTML parse mode. */
export function escHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The plain reading of a formatted message — for the conversation log, a push
 *  notification, or an on-screen preview, where tags would show as clutter. */
export function stripTelegramHtml(text: string): string {
  return text
    .replace(/<\/?(?:b|i|u|s|code|pre|blockquote)>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** Only this module's own output counts as formatted — a customer typing
 *  "<b>" must be escaped like any other text, never passed through raw. */
const HAS_MARKUP = /^<b>[^<]*<\/b>\n(?:[^\n]*\n)?━{5,}/;

/** Visible width for alignment: Myanmar combining marks ride on their base
 *  letter and take no column of their own in a monospace block. */
function width(text: string): number {
  return [...text].filter((c) => !/[\u102b-\u103e\u1058-\u1059\u105e-\u1060\u1071-\u1074\u1082\u1085-\u1086\u108d\u109d\u200b-\u200f\ufeff]/.test(c)).length;
}

const padEnd = (text: string, to: number) => text + " ".repeat(Math.max(0, to - width(text)));
const padStart = (text: string, to: number) => " ".repeat(Math.max(0, to - width(text))) + text;

/** A monospace table: labels left, amounts right-aligned in one column.
 *  A row with an empty amount is a sub-heading inside the table. */
export function tgTable(rows: [label: string, amount: string][]): string {
  const labelW = Math.max(...rows.map(([l]) => width(l)), 0);
  const amountW = Math.max(...rows.map(([, a]) => width(a)), 0);
  const lines = rows.map(([label, amount]) =>
    amount ? `${padEnd(label, labelW)}  ${padStart(amount, amountW)}` : label);
  return `<pre>${escHtml(lines.join("\n"))}</pre>`;
}

/** One boxed section: a bold heading over a blockquote box. */
export function tgSection(heading: string, body: string): string {
  return `<b>${escHtml(heading)}</b>\n<blockquote>${body}</blockquote>`;
}

/** Title, divider, then the sections — the whole house style in one call. */
export function tgMessage(title: string, subtitle: string | null, sections: string[]): string {
  return [
    `<b>${escHtml(title)}</b>`,
    ...(subtitle ? [escHtml(subtitle)] : []),
    TG_DIVIDER,
    ...sections,
  ].join("\n");
}

/** A structured log entry: title, then the fields aligned like a log file —
 *  time, actor, action, result, one field per line in a monospace box. */
export function tgLog(title: string, fields: [label: string, value: string][]): string {
  return tgMessage(title, null, [tgTable(fields)]);
}

/** One plain line dressed: "label: value" keeps the label plain and bolds the
 *  value; a "- item" line keeps its dash; anything else is escaped as-is. */
function dressLine(line: string): string {
  const kv = /^([^:]{1,40}):\s+(.+)$/.exec(line.trim());
  if (kv && !line.trimStart().startsWith("-")) {
    return `${escHtml(kv[1])}: <b>${escHtml(kv[2])}</b>`;
  }
  return escHtml(line.trim());
}

/** A plain-text template in the house style: first line the bold title, a
 *  divider, and every blank-line-separated group boxed on its own. A one-line
 *  message (a prompt, a confirmation) stays a plain line — boxing it would
 *  shout. Text that already carries the markup is returned untouched. */
export function premiumText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || HAS_MARKUP.test(trimmed)) return text;
  const lines = trimmed.split("\n");
  if (lines.length === 1) return escHtml(trimmed);
  const [title, ...rest] = lines;
  const groups: string[][] = [[]];
  for (const line of rest) {
    if (!line.trim()) { if (groups[groups.length - 1].length) groups.push([]); }
    else groups[groups.length - 1].push(line);
  }
  const sections = groups.filter((g) => g.length).map((g) => {
    // A group opening with a short heading line (no colon, no dash) that has
    // lines under it: the heading stands bold over its box.
    const [first, ...under] = g;
    const heading = under.length > 0 && !first.includes(":") && !first.trimStart().startsWith("-")
      && width(first.trim()) <= 32;
    const body = (heading ? under : g).map(dressLine).join("\n");
    return heading
      ? tgSection(first.trim(), body)
      : `<blockquote>${body}</blockquote>`;
  });
  return tgMessage(title.trim(), null, sections);
}
