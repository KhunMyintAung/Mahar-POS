import { MCP_ALL_SCOPES, MCP_FINE_SCOPES, MCP_SCOPES, type McpContext } from "./types";

/** MCP prompts and resources for Mahar POS. Prompts are reusable task
 *  templates the client can offer the user; each expands to one user message
 *  telling the model which tools to call and how to report. Resources are
 *  read-only reference documents (guide + scope guide). Neither touches shop
 *  data itself — the tools named inside still enforce token scopes. */

export interface McpPromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface McpPromptDef {
  name: string;
  title: string;
  description: string;
  arguments: McpPromptArgument[];
  build: (args: Record<string, string>) => string;
}

const COMMON_ARGS: McpPromptArgument[] = [
  { name: "branchId", description: "Branch id to limit to (omit for all branches this token can see)" },
  { name: "language", description: "Language for the reply, e.g. Burmese or English (default: the user's language)" },
];

function scopeLines(args: Record<string, string>): string {
  const lines: string[] = [];
  if (args.branchId) lines.push(`Limit everything to branchId "${args.branchId}".`);
  lines.push(
    args.language
      ? `Reply in ${args.language}.`
      : "Reply in the user's language."
  );
  lines.push(
    "Money amounts from the tools are in currency units (e.g. MMK kyat), not minor units — present them as-is with thousands separators.",
    "Use only the tools named below; if one is missing, the token lacks its scope — say so plainly instead of guessing numbers.",
    "Do not change any data unless the user explicitly agrees first."
  );
  return lines.join("\n");
}

export const MCP_PROMPTS: McpPromptDef[] = [
  {
    name: "daily_shop_summary",
    title: "Daily shop summary",
    description: "Summarize today's sales, money in/out, repairs and anything needing attention.",
    arguments: [
      { name: "date", description: "Day to summarize, YYYY-MM-DD (default: today in shop time)" },
      ...COMMON_ARGS,
    ],
    build: (args) =>
      [
        `Summarize the shop's day${args.date ? ` on ${args.date}` : " today"}.`,
        "Call dashboard_summary and daily_close_status for the day, sales_history for the day's sales, and list_repairs for jobs received or delivered that day.",
        "Report, in short sections: total sales and number of sales, cash vs credit, money in and out by wallet, repairs in/out and repair income, and anything unusual (big discounts, cancellations, unpaid balances created).",
        "End with at most three things that need the owner's attention.",
        scopeLines(args),
      ].join("\n"),
  },
  {
    name: "low_stock_review",
    title: "Low stock review",
    description: "Find items running low or out of stock and suggest what to reorder.",
    arguments: [
      { name: "threshold", description: "Stock level at or below which an item counts as low (default: use the shop's low-stock flag)" },
      ...COMMON_ARGS,
    ],
    build: (args) =>
      [
        "Review stock levels for items that are running low or out of stock" +
          (args.threshold ? ` (at or below ${args.threshold} units)` : "") +
          ".",
        "Call stock_levels (paginate with limit/offset until hasMore is false) and best_selling_items for recent demand.",
        "List the low items grouped by category with current stock, and mark which of them are also best sellers — those are urgent.",
        "Suggest a reorder quantity for each urgent item based on its recent sales pace, and say what you based it on. Do not create purchases; just present the list for approval.",
        scopeLines(args),
      ].join("\n"),
  },
  {
    name: "credit_collection_review",
    title: "Credit collection review",
    description: "Review who owes the shop money, oldest and largest debts first, with a collection plan.",
    arguments: [
      { name: "minAmount", description: "Only show debts of at least this amount, in currency units" },
      ...COMMON_ARGS,
    ],
    build: (args) =>
      [
        "Review outstanding customer credit (money owed to the shop)" +
          (args.minAmount ? ` of at least ${args.minAmount}` : "") +
          ".",
        "Call credit_balances for totals per customer, then list_credit_records for the open records (paginate until hasMore is false).",
        "Present: total outstanding, then customers ordered by oldest debt first with amount owed, age of the oldest record, and phone number when available.",
        "Flag anyone over their credit limit or with very old debt, and suggest who to contact first and what to say. Do not record collections — that needs the user's confirmation per payment.",
        scopeLines(args),
      ].join("\n"),
  },
  {
    name: "repair_follow_up",
    title: "Repair follow-up",
    description: "List repair jobs waiting on parts, approval, pickup or payment, oldest first.",
    arguments: [
      { name: "status", description: "Only this repair status, e.g. WAITING_PARTS (default: all open jobs)" },
      ...COMMON_ARGS,
    ],
    build: (args) =>
      [
        "Follow up open repair jobs" + (args.status ? ` with status ${args.status}` : "") + ".",
        "Call list_repairs for open jobs (paginate until hasMore is false) and list_part_orders for parts still on order.",
        "Group jobs by what they are waiting on: parts, customer approval, ready for pickup, or payment. Within each group, oldest first, with job number, customer, device, days waiting and amount still owed.",
        "Call out jobs waiting unusually long and suggest the next action for each group. Do not change any job status without the user's agreement.",
        scopeLines(args),
      ].join("\n"),
  },
  {
    name: "month_end_report",
    title: "Month-end report",
    description: "Produce a month-end report: revenue, profit, expenses, stock value and debts.",
    arguments: [
      { name: "month", description: "Month to report, YYYY-MM (default: the current month in shop time)" },
      ...COMMON_ARGS,
    ],
    build: (args) =>
      [
        `Produce the month-end report${args.month ? ` for ${args.month}` : " for this month"}.`,
        "Call reports_summary for the month, list_income_expense for the month's income and expenses, stock_levels for stock value, credit_balances for money owed to the shop, and list_payables for money the shop owes suppliers.",
        "Report in sections: revenue and gross profit, other income, expenses by category, net result, stock value on hand, receivables, payables, and the month's best-selling items (best_selling_items).",
        "Compare with the previous month when the tools return it, note the biggest changes, and end with a short plain-language verdict on how the month went.",
        scopeLines(args),
      ].join("\n"),
  },
];

export function listMcpPrompts() {
  return MCP_PROMPTS.map(({ name, title, description, arguments: args }) => ({
    name,
    title,
    description,
    arguments: args,
  }));
}

/** Expand a prompt, or null when the name is unknown. Argument values must be
 *  strings (per MCP); the caller validates that before calling. */
export function getMcpPrompt(name: string, args: Record<string, string> = {}) {
  const prompt = MCP_PROMPTS.find((p) => p.name === name);
  if (!prompt) return null;
  return {
    description: prompt.description,
    messages: [
      { role: "user", content: { type: "text", text: prompt.build(args) } },
    ],
  };
}

// --- Resources ------------------------------------------------------------

export interface McpResourceDef {
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
}

export const MCP_RESOURCES: McpResourceDef[] = [
  {
    uri: "maharpos://guide",
    name: "guide",
    title: "Mahar POS MCP guide",
    description: "How this server works: transport, sessions, money, errors, rate limits, prompts.",
    mimeType: "text/markdown",
  },
  {
    uri: "maharpos://scopes",
    name: "scopes",
    title: "Mahar POS scope guide",
    description: "Coarse and fine-grained token scopes and what each one unlocks.",
    mimeType: "text/markdown",
  },
];

function guideText(): string {
  return [
    "# Mahar POS MCP guide",
    "",
    "Streamable HTTP MCP server for one shop (business) per bearer token.",
    "Authenticate with `Authorization: Bearer mcp_...` (or `x-api-key: mcp_...`).",
    "",
    "## Sessions",
    "Stateless: initialize returns an `Mcp-Session-Id` for clients that track one,",
    "but any session id — or none — is accepted on later requests. DELETE always",
    "succeeds (204) once authenticated. GET with `Accept: text/event-stream` opens",
    "a heartbeat-only stream (`: connected`, then `: heartbeat` every 15s); this",
    "server sends no notifications of its own.",
    "",
    "## Conventions",
    "- Money in tool arguments and results is in currency units (e.g. MMK kyat), not minor units.",
    "- List tools paginate with limit/offset and report total, hasMore, nextOffset.",
    "- Destructive tools (adjust_stock, wallet_transfer, wallet_adjust, cancel_sale)",
    "  need confirmation for EVERY token, admin included: pass `confirm: true`, or",
    "  call with `preview: true` first (writes nothing) and execute within 5 minutes",
    "  with the returned `confirmToken` and the exact same arguments. adjust_stock,",
    "  wallet_adjust and cancel_sale also require a non-empty `reason`.",
    "- Batch requests: a JSON array of JSON-RPC messages is accepted; notifications",
    "  in a batch get no response entry, an empty batch is an error, and one",
    "  requestId (x-request-id) covers the whole batch. Prefer single requests for",
    "  writes so each result/error is unambiguous.",
    "- Audit: tokens with `audit:read` (or admin) see `list_audit_logs`; MCP writes",
    "  appear there as module `mcp`, action `mcp.<tool>`, with actor, token,",
    "  requestId and timestamp. Coarse `read` alone does not unlock the audit log.",
    "",
    "## Tool notes (detail kept out of tools/list)",
    "- purchase_create: purpose SALE/SERVICE is report-only; omitted, the supplier's",
    "  supplier_type decides, and an unset type errors asking Sale or Service (ask",
    "  the user, pass purpose, save it via update_supplier). Always recorded today",
    "  (shop time); a past/future date is ignored and reported as dateNote.",
    "  The paid part is filed automatically as the outgoing/expense record",
    "  (Daily Sale/Service, result `expenseId`) — do not add another expense.",
    "- link_purchase_expense: backfill for an older paid purchase whose wallet",
    "  already shows the purchase payment but which has no expense record.",
    "  purchaseId or txnNo (PUR-000027); links Daily Sale/Service Expense",
    "  (paidAmount, purchase date, PUR number + supplier) moving NO wallet",
    "  money. Never use record_expense for this — it deducts the wallet again.",
    "  One per purchase; repeating returns the existing expense.",
    "- create_sale: clientRef required/idempotent; payment.mode cash/credit/partial;",
    "  apply_tax omitted follows shop tax settings, true forces (refused if tax off),",
    "  false sells without tax.",
    "- update_repair_status: delivering collects the outstanding balance (finalCost +",
    "  walletId unless already paid / repair money recorded separately); partsCost",
    "  moves no money; collect without delivering via pay_repair.",
    "- CSV imports: dry_run defaults true (report only); dry_run:false really imports.",
    "  Max 1000 rows and 2,000,000 csv characters per call; every row is reported;",
    "  clientRef dedupes a real import only.",
    "- delete_item_image: delete one photo by imageId (images[].id),",
    "  destructive (confirm:true or preview confirmToken).",
    "- upload_item_image: one photo per call, max 4 per item. Prefer",
    "  externalImageUrl (link only, no bytes stored: Google Drive share link,",
    "  Sheet cell link/=IMAGE formula, public https image) so data stays small;",
    "  dataUrl/imageBase64/imageUrl store bytes (JPEG/PNG/WebP, at most 400 KB).",
    "  onlineVisible:true publishes in the same call, or use",
    "  set_item_online_visibility (itemId/itemIds) / update_item onlineVisible.",
    "  list_items online_visible filters; items carry imageCount/images.",
    "- create_credit / create_payable: record a receivable/payable (customerId/",
    "  supplierId or person{name,phone}). No walletId = record only (credit sale,",
    "  supplier credit, opening balance); walletId = a cash loan, money out of",
    "  (credit) or into (payable) that wallet now. Collect/repay with",
    "  collect_credit / pay_supplier.",
    "- Money-moving writes (pay_repair, pay_supplier, collect_credit, biller_topup,",
    "  record_income/expense): walletId may be omitted only when unambiguous;",
    "  amounts in currency units; pass clientRef to make a retry safe.",
    "- Write tools accept a `clientRef` idempotency key where documented: retrying",
    "  with the same clientRef returns the original result instead of writing twice.",
    "- Call the `whoami` tool to see this token's business, scopes and branches.",
    "",
    "## Errors",
    "Tool failures are isError results whose structuredContent.error is",
    "`{ code, message, field?, retryable, requestId, details? }`. Codes:",
    "VALIDATION_ERROR, SCOPE_REQUIRED, CONFIRMATION_REQUIRED, NOT_FOUND, CONFLICT,",
    "FORBIDDEN, BRANCH_NOT_ALLOWED, AUTHENTICATION_REQUIRED, RATE_LIMITED,",
    "UNKNOWN_TOOL, INVALID_REQUEST, METHOD_NOT_FOUND, INTERNAL_ERROR.",
    "Protocol errors carry the same object in error.data.error. Every response",
    "also has an x-request-id header matching the error's requestId.",
    "",
    "## Rate limits & caching",
    "120 requests per minute per token. Responses carry RateLimit-Limit,",
    "RateLimit-Remaining and RateLimit-Reset (seconds until the window frees up);",
    "a 429 also carries Retry-After. All responses are Cache-Control: no-store.",
    "",
    "## Prompts",
    ...MCP_PROMPTS.map((p) => `- ${p.name}: ${p.description}`),
    "",
    "## Scopes",
    "See the maharpos://scopes resource.",
    "",
  ].join("\n");
}

function scopeGuideText(ctx?: McpContext): string {
  const lines = [
    "# Mahar POS token scopes",
    "",
    "A tool runs when the token has `admin`, the tool's coarse scope, OR the",
    "tool's fine-grained scope. Fine scopes let a token see one part of the shop",
    "(e.g. only `finance:read`) instead of everything `read` allows. A fine",
    "`:read` also unlocks that domain's CSV export; a fine `:write` its CSV import.",
    "Sales are special: `pos:write` (or coarse `sale`) is required — plain",
    "`write` does not ring up sales.",
    "",
    "## Coarse scopes",
    ...MCP_SCOPES.map((s) => `- ${s}`),
    "",
    "## Fine-grained scopes",
    ...MCP_FINE_SCOPES.map((s) => `- ${s}`),
    "",
    `All scope strings a token may carry: ${MCP_ALL_SCOPES.join(", ")}.`,
    "",
  ];
  if (ctx) {
    lines.push(
      "## This token",
      `- Name: ${ctx.tokenName}`,
      `- Scopes: ${ctx.scopes.join(", ") || "(none)"}`,
      `- Branches: ${ctx.branchIds.length ? ctx.branchIds.join(", ") : "all branches of the business"}`,
      ""
    );
  }
  return lines.join("\n");
}

/** Read a resource by URI, or null when unknown. */
export function readMcpResource(uri: string, ctx?: McpContext) {
  const def = MCP_RESOURCES.find((r) => r.uri === uri);
  if (!def) return null;
  const text = uri === "maharpos://scopes" ? scopeGuideText(ctx) : guideText();
  return { contents: [{ uri: def.uri, mimeType: def.mimeType, text }] };
}
