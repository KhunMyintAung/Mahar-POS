import { ZodError } from "zod";
import { todayBusinessDate } from "../dates";
import { getMcpTools } from "./server";
import {
  hasScope,
  McpToolError,
  safeErrorDetail,
  type McpContext,
  type McpScope,
  type McpToolDef,
} from "./types";

/** Bot API: a plain REST layer over the MCP tools for bot builders and webhook
 *  platforms (Telegram/Discord/WhatsApp bots, n8n, Make, Zapier) that cannot
 *  speak MCP. Same mcp_ bearer token, same scopes, same branch limits, same
 *  audit trail (writes run the very same tool code, which audits itself).
 *  JSON in, JSON out; errors are { error: { code, message } }. */

export interface BotEndpoint {
  method: "GET" | "POST";
  path: string;
  scope: McpScope;
  tool: string;
  description: string;
}

export const BOT_ENDPOINTS: BotEndpoint[] = [
  { method: "GET", path: "/api/bot/summary", scope: "read", tool: "dashboard_summary", description: "Today at a glance: sales, income, expenses, balances, open repairs, low stock" },
  { method: "GET", path: "/api/bot/items", scope: "read", tool: "list_items", description: "Search items (?search=&category=&branchId=&low_stock_only=1&limit=)" },
  { method: "GET", path: "/api/bot/stock", scope: "read", tool: "stock_levels", description: "Stock per item per branch, lowest first (?search=&branchId=&low_stock_only=1&limit=)" },
  { method: "GET", path: "/api/bot/sales", scope: "read", tool: "sales_history", description: "Sales in a range with totals (?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId=&search=&limit=)" },
  { method: "GET", path: "/api/bot/sales/today", scope: "read", tool: "sales_history", description: "Today's sales with totals (?branchId=&limit=)" },
  { method: "GET", path: "/api/bot/repairs", scope: "read", tool: "list_repairs", description: "Repair jobs, newest first (?status=&search=&branchId=&limit=)" },
  { method: "POST", path: "/api/bot/sale", scope: "sale", tool: "create_sale", description: "Create a sale. Body = create_sale arguments; clientRef (or Idempotency-Key header) required" },
];

export interface BotResult {
  status: number;
  body: unknown;
}

function botError(status: number, code: string, message: string): BotResult {
  return { status, body: { error: { code, message } } };
}

/** Money may be BigInt minor units inside tool results; JSON needs strings. */
function jsonSafe(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value ?? { ok: true }, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  ) as unknown;
}

function str(query: URLSearchParams, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = query.get(name)?.trim();
    if (value) return value;
  }
  return undefined;
}

function bool(query: URLSearchParams, name: string): boolean | undefined {
  const value = query.get(name)?.trim().toLowerCase();
  if (value === undefined || value === "") return undefined;
  if (["1", "true", "yes"].includes(value)) return true;
  if (["0", "false", "no"].includes(value)) return false;
  return undefined;
}

function limit(query: URLSearchParams): number | undefined {
  const raw = Number(query.get("limit"));
  return Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 200) : undefined;
}

/** Drop undefined so strict zod schemas see only what the caller sent. */
function compact(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
}

/** Map a bot endpoint + query/body onto MCP tool arguments. */
export function botToolArgs(
  endpoint: string,
  query: URLSearchParams,
  body: unknown,
  today: string = todayBusinessDate()
): Record<string, unknown> {
  switch (endpoint) {
    case "summary":
      return compact({ branchId: str(query, "branchId") });
    case "items":
      return compact({
        search: str(query, "search", "q"),
        category: str(query, "category"),
        branchId: str(query, "branchId"),
        low_stock_only: bool(query, "low_stock_only"),
        include_inactive: bool(query, "include_inactive"),
        limit: limit(query),
      });
    case "stock":
      return compact({
        search: str(query, "search", "q"),
        branchId: str(query, "branchId"),
        low_stock_only: bool(query, "low_stock_only"),
        limit: limit(query),
      });
    case "sales":
      return compact({
        from: str(query, "from"),
        to: str(query, "to"),
        branchId: str(query, "branchId"),
        search: str(query, "search", "q"),
        limit: limit(query),
      });
    case "sales/today":
      return compact({
        from: today,
        to: today,
        branchId: str(query, "branchId"),
        search: str(query, "search", "q"),
        limit: limit(query),
      });
    case "repairs":
      return compact({
        status: str(query, "status")?.toUpperCase(),
        search: str(query, "search", "q"),
        branchId: str(query, "branchId"),
        limit: limit(query),
      });
    case "sale":
      return body && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    default:
      return {};
  }
}

const ENDPOINT_TOOL: Record<string, string> = {
  summary: "dashboard_summary",
  items: "list_items",
  stock: "stock_levels",
  sales: "sales_history",
  "sales/today": "sales_history",
  repairs: "list_repairs",
  sale: "create_sale",
};

/** Run one bot endpoint for an authenticated token. Pure apart from the tool
 *  itself, so tests pass their own registry. Scope is enforced here exactly
 *  as tools/call enforces it; writes audit inside the tool. */
export async function handleBotRequest(
  ctx: McpContext,
  endpoint: string,
  input: { query?: URLSearchParams; body?: unknown; today?: string },
  tools?: McpToolDef[]
): Promise<BotResult> {
  const toolName = ENDPOINT_TOOL[endpoint];
  if (!toolName) return botError(404, "not_found", `Unknown bot endpoint: /api/bot/${endpoint}`);
  const registry = tools ?? (await getMcpTools());
  const tool = registry.find((t) => t.name === toolName);
  if (!tool) return botError(500, "internal", `Tool ${toolName} is not available`);
  if (!hasScope(ctx.scopes, tool.scope)) {
    return botError(
      403,
      "forbidden_scope",
      `This token does not have the "${tool.scope}" scope, which /api/bot/${endpoint} needs. ` +
        `Its scopes are: ${ctx.scopes.join(", ") || "(none)"}.`
    );
  }
  const args = botToolArgs(endpoint, input.query ?? new URLSearchParams(), input.body, input.today);
  if (tool.destructive && !hasScope(ctx.scopes, "admin") && args.confirm !== true) {
    return botError(403, "confirm_required", `${tool.name} is destructive; pass "confirm": true.`);
  }
  let parsed: unknown;
  try {
    parsed = tool.schema.parse(args);
  } catch (e) {
    if (e instanceof ZodError) {
      const issues = e.issues.map((i) => `${i.path.join(".") || "(arguments)"}: ${i.message}`).join("; ");
      return botError(400, "invalid_arguments", `Invalid arguments: ${issues}`);
    }
    console.error(`[bot] ${endpoint} (${tool.name}) argument validation failed`, e);
    return botError(500, "internal", `${endpoint} failed: ${safeErrorDetail(e)}`);
  }
  try {
    const value = await tool.run(ctx, parsed as never);
    return { status: endpoint === "sale" ? 201 : 200, body: jsonSafe(value) };
  } catch (e) {
    if (e instanceof McpToolError) return botError(400, "tool_error", e.message);
    console.error(`[bot] ${endpoint} (${tool.name}) failed`, e);
    return botError(500, "internal", `${endpoint} failed: ${safeErrorDetail(e)}`);
  }
}
