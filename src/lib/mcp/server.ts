import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import {
  effectiveFineScopes,
  hasToolScope,
  McpToolError,
  type McpContext,
  type McpFineScope,
  type McpToolDef,
} from "./types";
import {
  classifyMcpError,
  confirmationRequiredError,
  scopeRequiredError,
  structuredError,
  toolErrorResult,
  validationError,
  type McpStructuredError,
} from "./errors";
import { getMcpPrompt, listMcpPrompts, MCP_PROMPTS, MCP_RESOURCES, readMcpResource } from "./prompts";

export { MCP_PROMPTS, MCP_RESOURCES } from "./prompts";
export type { McpStructuredError } from "./errors";

/** The MCP server core: JSON-RPC 2.0 dispatch for the Streamable HTTP transport at
 *  POST /api/mcp. Pure apart from running the tools, so tests pass their own registry.
 *  The real registry (readTools + writeTools) is loaded lazily so importing this file
 *  never pulls in the whole service layer.
 *
 *  Stateless sessions: initialize issues an Mcp-Session-Id at the route layer,
 *  but dispatch keeps no session state and accepts any or no session id.
 *  Every tool failure is an isError result with structuredContent.error
 *  { code, message, field?, retryable, requestId } (see errors.ts), and every
 *  JSON-RPC error carries the same object in error.data.error. */

/** Supported protocol revisions, newest first. initialize echoes the client's
 *  version when it is one of these and otherwise answers with the latest. The
 *  route rejects an MCP-Protocol-Version header outside this list with 400. */
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const MCP_SERVER_INFO = { name: "mahar-pos", title: "Mahar POS", version: "1.2.0" };

export function isSupportedProtocolVersion(value: string): boolean {
  return (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(value);
}

let registry: Promise<McpToolDef[]> | null = null;

/** Every tool this server offers, before scope filtering. */
export function getMcpTools(): Promise<McpToolDef[]> {
  registry ??= Promise.all([
    import("./readTools"),
    import("./extraReadTools"),
    import("./writeTools"),
  ]).then(([read, extra, write]) => [...read.readTools, ...extra.extraReadTools, ...write.writeTools]);
  return registry;
}

// --- Fine-scope mapping ----------------------------------------------------

/** Explicit fine scope per tool name, for names whose category is ambiguous.
 *  Everything else is mapped by category patterns in fineScopeForTool. */
export const TOOL_FINE_SCOPES: Record<string, McpFineScope> = {
  branches: "pos:read",
  dashboard_summary: "reports:read",
  reports_summary: "reports:read",
  daily_close_status: "reports:read",
  export_report_csv: "reports:read",
  best_selling_items: "pos:read",
  sale_detail: "pos:read",
  sales_history: "pos:read",
  export_sales_csv: "pos:read",
  list_trade_ins: "pos:read",
  credit_balances: "customers:read",
  list_credit_records: "customers:read",
  collect_credit: "customers:write",
  create_credit: "customers:write",
  create_payable: "finance:write",
  upload_item_image: "inventory:write",
  delete_item_image: "inventory:write",
  set_item_online_visibility: "inventory:write",
  list_audit_logs: "audit:read",
  lookup_imei: "inventory:read",
  purchase_detail: "inventory:read",
  list_purchases: "inventory:read",
  purchase_create: "inventory:write",
  link_purchase_expense: "finance:write",
  pay_supplier: "finance:write",
  list_payables: "finance:read",
  list_pawns: "finance:read",
  money_service_summary: "finance:read",
  biller_balances: "finance:read",
  biller_audit: "finance:read",
  biller_topup: "finance:write",
  partner_jobs: "partners:read",
  partner_job_update: "partners:write",
  payroll_summary: "hr:read",
  attendance_summary: "hr:read",
  staff_list: "hr:read",
};

const CATEGORY_PATTERNS: [RegExp, string][] = [
  [/customer|credit/, "customers"],
  [/repair|part_order/, "repairs"],
  [/supplier/, "suppliers"],
  [/staff|payroll|attendance|employee/, "hr"],
  [/wallet|income|expense|biller|pawn|payable|money/, "finance"],
  [/item|stock|categor|purchase|imei/, "inventory"],
  [/sale|trade_in|branch/, "pos"],
  [/report|dashboard|daily_close/, "reports"],
  [/partner/, "partners"],
  [/audit/, "audit"],
];

/** The fine scope that, on its own, also unlocks this tool: the tool's own
 *  `fineScope` when declared (null = coarse/admin only), else TOOL_FINE_SCOPES,
 *  else a category pattern over the name with :read for read/export tools and
 *  :write for write/sale/import tools. Undefined when no category matches —
 *  such tools stay coarse-scope only rather than guessing a grant. */
export function fineScopeForTool(tool: {
  name: string;
  scope: McpToolDef["scope"];
  fineScope?: McpFineScope | null;
}): McpFineScope | undefined {
  if (tool.fineScope !== undefined) return tool.fineScope ?? undefined;
  const explicit = TOOL_FINE_SCOPES[tool.name];
  if (explicit) return explicit;
  const category = CATEGORY_PATTERNS.find(([re]) => re.test(tool.name))?.[1];
  if (!category) return undefined;
  const action = tool.scope === "read" || tool.scope === "export" ? "read" : "write";
  const candidate = `${category}:${action}`;
  // reports/audit have no :write fine scope; a write tool in those categories
  // (none today) stays coarse-only instead of inventing a scope string.
  return candidate === "reports:write" || candidate === "audit:write"
    ? undefined
    : (candidate as McpFineScope);
}

/** May this token run this tool (coarse scope OR mapped fine scope OR admin)? */
export function canRunTool(ctx: McpContext, tool: McpToolDef): boolean {
  return hasToolScope(ctx.scopes, { scope: tool.scope, fineScope: fineScopeForTool(tool) });
}

// --- Annotations -----------------------------------------------------------

/** tools/list annotations. Read-only is decided by scope alone (read/export):
 *  a name heuristic mislabelled write tools such as update_repair_status
 *  (ends in _status) as read-only/idempotent. Export tools only read, despite
 *  their distinct scope. Idempotent defaults to read-only; a tool may declare
 *  `idempotent` itself to override either way. */
export function toolAnnotations(tool: {
  name: string;
  title: string;
  scope: McpToolDef["scope"];
  destructive?: boolean;
  idempotent?: boolean;
}) {
  const readOnlyHint = tool.scope === "read" || tool.scope === "export";
  return {
    title: tool.title,
    readOnlyHint,
    destructiveHint: Boolean(tool.destructive),
    idempotentHint: tool.idempotent ?? readOnlyHint,
    openWorldHint: false,
  };
}

// --- whoami (built-in tool) -------------------------------------------------

/** Built-in identity tool: handled in dispatch, always listed, needs no scope
 *  (any authenticated token may ask who it is). Exported so docs/UI can show
 *  the same definition the server advertises. */
export const whoamiTool = {
  name: "whoami",
  title: "Who am I",
  description:
    "Identify this MCP token: business, token name, scopes (coarse, fine and effective), " +
    "allowed branches, server and protocol versions. Call this first when unsure what " +
    "the token may access. Needs no scope.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  outputSchema: {
    type: "object",
    properties: {
      businessId: { type: "string" },
      tokenId: { type: "string" },
      tokenName: { type: "string" },
      scopes: { type: "array", items: { type: "string" } },
      coarseScopes: { type: "array", items: { type: "string" } },
      fineScopes: { type: "array", items: { type: "string" } },
      effectiveFineScopes: { type: "array", items: { type: "string" } },
      branchIds: { type: "array", items: { type: "string" } },
      branchScope: { type: "string", enum: ["all", "restricted"] },
      server: { type: "object" },
      protocolVersions: { type: "array", items: { type: "string" } },
      prompts: { type: "array", items: { type: "string" } },
      resources: { type: "array", items: { type: "string" } },
      requestId: { type: "string" },
    },
    required: ["businessId", "tokenName", "scopes", "branchIds", "branchScope"],
  },
  annotations: {
    title: "Who am I",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
} as const;

function whoamiResult(ctx: McpContext, requestId: string) {
  return {
    businessId: ctx.businessId,
    tokenId: ctx.tokenId,
    tokenName: ctx.tokenName,
    scopes: [...ctx.scopes],
    coarseScopes: ctx.scopes.filter((s) => !s.includes(":")),
    fineScopes: ctx.scopes.filter((s) => s.includes(":")),
    effectiveFineScopes: effectiveFineScopes(ctx.scopes),
    branchIds: [...ctx.branchIds],
    branchScope: ctx.branchIds.length ? "restricted" : "all",
    server: MCP_SERVER_INFO,
    protocolVersions: [...MCP_PROTOCOL_VERSIONS],
    prompts: MCP_PROMPTS.map((p) => p.name),
    resources: MCP_RESOURCES.map((r) => r.uri),
    requestId,
  };
}

// --- JSON-RPC plumbing ------------------------------------------------------

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: JsonRpcId;
  method?: unknown;
  params?: Record<string, unknown>;
}

function result(id: JsonRpcId, value: unknown) {
  return { jsonrpc: "2.0", id, result: value };
}

function rpcError(id: JsonRpcId, code: number, error: McpStructuredError) {
  return { jsonrpc: "2.0", id, error: { code, message: error.message, data: { error } } };
}

/** Money is BigInt minor units in the database; tools may return it raw. */
function stringify(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "null";
}

function toolResult(value: unknown) {
  const out: Record<string, unknown> = {
    content: [{ type: "text", text: stringify(value ?? { ok: true }) }],
  };
  // structuredContent must be an object; arrays and scalars travel as text only.
  if (value && typeof value === "object" && !Array.isArray(value)) {
    out.structuredContent = JSON.parse(stringify(value)) as Record<string, unknown>;
  }
  return out;
}

const TOOLS_PAGE_SIZE = 50;

/** tools/list cursors are opaque to clients: a base64url-encoded list offset. */
function encodeCursor(offset: number): string {
  return Buffer.from(`offset:${offset}`, "utf8").toString("base64url");
}

/** The offset a cursor points at, 0 for no cursor, or null when it is not one
 *  this server issued (the caller answers with an Invalid params error). */
function decodeCursor(cursor: unknown): number | null {
  if (cursor === undefined || cursor === null || cursor === "") return 0;
  if (typeof cursor !== "string") return null;
  const match = /^offset:(\d+)$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!match) return null;
  const offset = Number(match[1]);
  return Number.isSafeInteger(offset) ? offset : null;
}

async function callTool(
  ctx: McpContext,
  tools: McpToolDef[],
  params: Record<string, unknown>,
  requestId: string
) {
  const name = typeof params.name === "string" ? params.name : "";
  if (name === whoamiTool.name) return toolResult(whoamiResult(ctx, requestId));
  const tool = tools.find((t) => t.name === name);
  if (!tool) return null; // caller turns this into a protocol error
  const fineScope = fineScopeForTool(tool);
  if (!hasToolScope(ctx.scopes, { scope: tool.scope, fineScope })) {
    return toolErrorResult(
      scopeRequiredError({
        toolName: tool.name,
        requiredScope: tool.scope,
        fineScope,
        currentScopes: ctx.scopes,
        requestId,
      })
    );
  }
  const args = (params.arguments ?? {}) as Record<string, unknown>;
  if (tool.destructive && args.confirm !== true && args.preview !== true && typeof args.confirmToken !== "string") {
    return toolErrorResult(confirmationRequiredError(tool.name, requestId));
  }
  let parsed: unknown;
  try {
    parsed = tool.schema.parse(args);
  } catch (e) {
    if (e instanceof ZodError) return toolErrorResult(validationError(e, requestId, tool.name));
    console.error(`[mcp] tool ${tool.name} argument validation failed`, e);
    return toolErrorResult(classifyMcpError(e, requestId, { toolName: tool.name }));
  }
  try {
    return toolResult(await tool.run({ ...ctx, requestId }, parsed as never));
  } catch (e) {
    if (!(e instanceof McpToolError)) console.error(`[mcp] tool ${tool.name} failed`, e);
    return toolErrorResult(classifyMcpError(e, requestId, { toolName: tool.name }));
  }
}

function listTools(ctx: McpContext, tools: McpToolDef[], params: Record<string, unknown>, requestId: string, id: JsonRpcId) {
  const offset = decodeCursor(params.cursor);
  if (offset === null) {
    return rpcError(
      id,
      -32602,
      structuredError("VALIDATION_ERROR", "Invalid params: unrecognized cursor", requestId, {
        field: "cursor",
      })
    );
  }
  // whoami first, always visible; a registry tool of the same name is shadowed.
  const visible: Record<string, unknown>[] = [{ ...whoamiTool }];
  for (const t of tools) {
    if (t.name === whoamiTool.name || !canRunTool(ctx, t)) continue;
    const fineScope = fineScopeForTool(t);
    visible.push({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      // A tool's own outputSchema when it declares one; otherwise the
      // generic object schema (structuredContent is always a plain
      // object when present).
      outputSchema: t.outputSchema ?? { type: "object", additionalProperties: true },
      annotations: toolAnnotations(t),
      _meta: { scope: t.scope, ...(fineScope ? { fineScope } : {}) },
    });
  }
  const page = visible.slice(offset, offset + TOOLS_PAGE_SIZE);
  const out: Record<string, unknown> = { tools: page };
  if (offset + TOOLS_PAGE_SIZE < visible.length) {
    out.nextCursor = encodeCursor(offset + TOOLS_PAGE_SIZE);
  }
  return result(id, out);
}

async function handleOne(
  ctx: McpContext,
  tools: McpToolDef[],
  body: unknown,
  requestId: string
): Promise<Record<string, unknown> | null> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return rpcError(
      null,
      -32600,
      structuredError("INVALID_REQUEST", "Invalid Request: expected a JSON-RPC 2.0 object", requestId)
    );
  }
  const req = body as JsonRpcRequest;
  const isNotification = !("id" in req) || req.id === undefined;
  const id: JsonRpcId = isNotification ? null : (req.id ?? null);
  if (typeof req.method !== "string" || !req.method) {
    return isNotification
      ? null
      : rpcError(
          id,
          -32600,
          structuredError("INVALID_REQUEST", "Invalid Request: method is required", requestId, {
            field: "method",
          })
        );
  }
  const params = (req.params ?? {}) as Record<string, unknown>;

  switch (req.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = isSupportedProtocolVersion(asked) ? asked : MCP_PROTOCOL_VERSIONS[0];
      return result(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          prompts: { listChanged: false },
          resources: { listChanged: false },
        },
        serverInfo: MCP_SERVER_INFO,
        instructions:
          "Mahar POS shop data. Money amounts in tool arguments and results are in currency units (e.g. MMK kyat), not minor units. " +
          "Tools are limited by this token's scopes and branches; destructive tools need confirm: true or a preview confirmToken for every token, admin included (preview: true writes nothing and returns a 5-minute confirmToken bound to the exact arguments). " +
          "Batch requests (a JSON array of JSON-RPC messages) are accepted; notifications in a batch get no response entry, an empty batch is an error, and one requestId covers the whole batch. " +
          "List tools paginate with limit/offset and report total, hasMore and nextOffset. " +
          "This server is stateless: any Mcp-Session-Id (or none) is accepted after initialize; there is no session to resume. " +
          "Call whoami to see this token's scopes and branches. Tool errors carry structuredContent.error {code, message, field?, retryable, requestId}. " +
          "Reusable task prompts are available via prompts/list, and the maharpos://guide and maharpos://scopes resources explain the server and its scopes.",
      });
    }
    case "ping":
      return result(id, {});
    case "tools/list":
      return listTools(ctx, tools, params, requestId, id);
    case "tools/call": {
      const out = await callTool(ctx, tools, params, requestId);
      if (out === null) {
        const name = typeof params.name === "string" ? params.name : "(missing name)";
        return rpcError(
          id,
          -32602,
          structuredError("UNKNOWN_TOOL", `Unknown tool: ${name}`, requestId, {
            field: "name",
            details: { tool: name },
          })
        );
      }
      return result(id, out);
    }
    case "prompts/list":
      return result(id, { prompts: listMcpPrompts() });
    case "prompts/get": {
      const name = typeof params.name === "string" ? params.name : "";
      const rawArgs = (params.arguments ?? {}) as Record<string, unknown>;
      const args: Record<string, string> = {};
      for (const [key, value] of Object.entries(rawArgs)) {
        if (typeof value !== "string") {
          return rpcError(
            id,
            -32602,
            structuredError(
              "VALIDATION_ERROR",
              `Invalid params: prompt argument "${key}" must be a string`,
              requestId,
              { field: key }
            )
          );
        }
        args[key] = value;
      }
      const prompt = getMcpPrompt(name, args);
      if (!prompt) {
        return rpcError(
          id,
          -32602,
          structuredError("NOT_FOUND", `Unknown prompt: ${name || "(missing name)"}`, requestId, {
            field: "name",
            details: { prompt: name, available: MCP_PROMPTS.map((p) => p.name) },
          })
        );
      }
      return result(id, prompt);
    }
    case "resources/list":
      return result(id, { resources: MCP_RESOURCES });
    case "resources/read": {
      const uri = typeof params.uri === "string" ? params.uri : "";
      const resource = readMcpResource(uri, ctx);
      if (!resource) {
        return rpcError(
          id,
          -32602,
          structuredError("NOT_FOUND", `Unknown resource: ${uri || "(missing uri)"}`, requestId, {
            field: "uri",
            details: { uri, available: MCP_RESOURCES.map((r) => r.uri) },
          })
        );
      }
      return result(id, resource);
    }
    case "resources/templates/list":
      return result(id, { resourceTemplates: [] });
    default:
      // notifications/initialized and friends need no answer.
      if (isNotification || req.method.startsWith("notifications/")) return null;
      return rpcError(
        id,
        -32601,
        structuredError("METHOD_NOT_FOUND", `Method not found: ${req.method}`, requestId, {
          field: "method",
          details: { method: req.method },
        })
      );
  }
}

export interface HandleMcpRequestOptions {
  /** Correlates structured errors with the HTTP response (x-request-id).
   *  Generated when omitted; one id covers a whole batch. */
  requestId?: string;
}

/** Handle one MCP request body (a single JSON-RPC message or a batch array).
 *  Returns the response body, or null when nothing should be sent back
 *  (notifications only — the route answers 202 with no body). */
export async function handleMcpRequest(
  ctx: McpContext,
  body: unknown,
  tools?: McpToolDef[],
  options?: HandleMcpRequestOptions
): Promise<unknown> {
  const requestId = options?.requestId || randomUUID();
  const registryTools = tools ?? (await getMcpTools());
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return rpcError(
        null,
        -32600,
        structuredError("INVALID_REQUEST", "Invalid Request: empty batch", requestId)
      );
    }
    const responses = (
      await Promise.all(body.map((b) => handleOne(ctx, registryTools, b, requestId)))
    ).filter((r) => r !== null);
    return responses.length ? responses : null;
  }
  return handleOne(ctx, registryTools, body, requestId);
}
