import { ZodError } from "zod";
import { hasScope, McpToolError, safeErrorDetail, type McpContext, type McpToolDef } from "./types";

/** The MCP server core: JSON-RPC 2.0 dispatch for the Streamable HTTP transport at
 *  POST /api/mcp. Pure apart from running the tools, so tests pass their own registry.
 *  The real registry (readTools + writeTools) is loaded lazily so importing this file
 *  never pulls in the whole service layer. */

/** Supported protocol revisions, newest first. initialize echoes the client's
 *  version when it is one of these and otherwise answers with the latest. */
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const MCP_SERVER_INFO = { name: "mahar-pos", title: "Mahar POS", version: "1.0.0" };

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

function rpcError(id: JsonRpcId, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** A tool-level failure the model can read and recover from (MCP isError content),
 *  as opposed to a protocol error. */
function toolError(message: string) {
  return { content: [{ type: "text", text: message }], isError: true };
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

async function callTool(ctx: McpContext, tools: McpToolDef[], params: Record<string, unknown>) {
  const name = typeof params.name === "string" ? params.name : "";
  const tool = tools.find((t) => t.name === name);
  if (!tool) return null; // caller turns this into a protocol error
  if (!hasScope(ctx.scopes, tool.scope)) {
    return toolError(
      `This token does not have the "${tool.scope}" scope, which ${tool.name} needs. ` +
        `Its scopes are: ${ctx.scopes.join(", ") || "(none)"}. Ask the shop owner for a token with that scope.`
    );
  }
  const args = (params.arguments ?? {}) as Record<string, unknown>;
  if (tool.destructive && !hasScope(ctx.scopes, "admin") && args.confirm !== true) {
    return toolError(
      `${tool.name} is destructive. Explain to the user what will change, get their agreement, ` +
        `then call it again with "confirm": true.`
    );
  }
  let parsed: unknown;
  try {
    parsed = tool.schema.parse(args);
  } catch (e) {
    if (e instanceof ZodError) {
      const issues = e.issues.map((i) => `${i.path.join(".") || "(arguments)"}: ${i.message}`).join("; ");
      return toolError(`Invalid arguments for ${tool.name}: ${issues}`);
    }
    console.error(`[mcp] tool ${tool.name} argument validation failed`, e);
    return toolError(`${tool.name} failed: ${safeErrorDetail(e)}`);
  }
  try {
    return toolResult(await tool.run(ctx, parsed as never));
  } catch (e) {
    if (e instanceof McpToolError) return toolError(e.message);
    console.error(`[mcp] tool ${tool.name} failed`, e);
    return toolError(`${tool.name} failed: ${safeErrorDetail(e)}`);
  }
}

async function handleOne(
  ctx: McpContext,
  tools: McpToolDef[],
  body: unknown
): Promise<Record<string, unknown> | null> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return rpcError(null, -32600, "Invalid Request: expected a JSON-RPC 2.0 object");
  }
  const req = body as JsonRpcRequest;
  const isNotification = !("id" in req) || req.id === undefined;
  const id: JsonRpcId = isNotification ? null : (req.id ?? null);
  if (typeof req.method !== "string" || !req.method) {
    return isNotification ? null : rpcError(id, -32600, "Invalid Request: method is required");
  }
  const params = (req.params ?? {}) as Record<string, unknown>;

  switch (req.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(asked)
        ? asked
        : MCP_PROTOCOL_VERSIONS[0];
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
          "Tools are limited by this token's scopes and branches; destructive tools need confirm: true. " +
          "List tools paginate with limit/offset and report total, hasMore and nextOffset.",
      });
    }
    case "ping":
      return result(id, {});
    case "tools/list": {
      const visible = tools.filter((t) => hasScope(ctx.scopes, t.scope));
      const offset = decodeCursor(params.cursor);
      if (offset === null) return rpcError(id, -32602, "Invalid params: unrecognized cursor");
      const page = visible.slice(offset, offset + TOOLS_PAGE_SIZE);
      const out: Record<string, unknown> = {
        tools: page.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          // A tool's own outputSchema when it declares one; otherwise the
          // generic object schema (structuredContent is always a plain
          // object when present).
          outputSchema: t.outputSchema ?? { type: "object", additionalProperties: true },
          annotations: {
            title: t.title,
            readOnlyHint: t.scope === "read",
            destructiveHint: Boolean(t.destructive),
            idempotentHint: t.idempotent ?? t.scope === "read",
            openWorldHint: false,
          },
        })),
      };
      if (offset + TOOLS_PAGE_SIZE < visible.length) {
        out.nextCursor = encodeCursor(offset + TOOLS_PAGE_SIZE);
      }
      return result(id, out);
    }
    case "tools/call": {
      const out = await callTool(ctx, tools, params);
      if (out === null) {
        return rpcError(id, -32602, `Unknown tool: ${typeof params.name === "string" ? params.name : "(missing name)"}`);
      }
      return result(id, out);
    }
    case "prompts/list":
      return result(id, { prompts: [] });
    case "resources/list":
      return result(id, { resources: [] });
    case "resources/templates/list":
      return result(id, { resourceTemplates: [] });
    default:
      // notifications/initialized and friends need no answer.
      if (isNotification || req.method.startsWith("notifications/")) return null;
      return rpcError(id, -32601, `Method not found: ${req.method}`);
  }
}

/** Handle one MCP request body (a single JSON-RPC message or a batch array).
 *  Returns the response body, or null when nothing should be sent back
 *  (notifications only — the route answers 202 with no body). */
export async function handleMcpRequest(
  ctx: McpContext,
  body: unknown,
  tools?: McpToolDef[]
): Promise<unknown> {
  const registryTools = tools ?? (await getMcpTools());
  if (Array.isArray(body)) {
    if (body.length === 0) return rpcError(null, -32600, "Invalid Request: empty batch");
    const responses = (await Promise.all(body.map((b) => handleOne(ctx, registryTools, b)))).filter(
      (r) => r !== null
    );
    return responses.length ? responses : null;
  }
  return handleOne(ctx, registryTools, body);
}
