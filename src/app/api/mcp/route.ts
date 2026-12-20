import { NextRequest, NextResponse } from "next/server";
import { authenticateMcp } from "@/lib/mcp/auth";
import { handleMcpRequest, MCP_PROTOCOL_VERSIONS, MCP_SERVER_INFO } from "@/lib/mcp/server";
import type { McpContext } from "@/lib/mcp/types";
import { inShopZone } from "@/lib/shopZone";
import { clientIp } from "@/lib/client-ip";

/** The MCP endpoint (Streamable HTTP): POST JSON-RPC 2.0 with a per-shop bearer
 *  token created in Settings. No session cookie is read here — the token alone
 *  decides the business, scopes and branches. The server itself is stateless:
 *  initialize issues an Mcp-Session-Id for clients that track one, and any
 *  session id a client sends back is accepted as-is. GET with an SSE Accept
 *  opens a heartbeat stream; DELETE ends a session. See docs/MCP.md. */

export const dynamic = "force-dynamic";

const ALLOW = "POST, GET, DELETE";

function rpcErrorResponse(status: number, code: number, message: string, headers?: Record<string, string>) {
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers }
  );
}

/** Behind a reverse proxy the request URL carries the internal bind address, so
 *  prefer the configured public origin, then the forwarded host (as in
 *  src/app/auth/handoff/route.ts). */
function publicOrigin(req: NextRequest): string {
  const configured = String(process.env.APP_URL || "").replace(/\/+$/, "");
  if (configured) return configured;
  const host = firstHeaderValue(req.headers.get("x-forwarded-host")) || req.headers.get("host");
  const proto = firstHeaderValue(req.headers.get("x-forwarded-proto")) || req.nextUrl.protocol.replace(/:$/, "");
  return host ? `${proto}://${host}` : req.nextUrl.origin;
}

function firstHeaderValue(value: string | null): string | null {
  const first = value?.split(",")[0]?.trim();
  return first || null;
}

/** DNS-rebinding guard: a browser Origin, when present, must name this host.
 *  Non-browser MCP clients send no Origin and pass through. */
function checkOrigin(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return rpcErrorResponse(403, -32000, "Forbidden: unrecognized Origin header");
  }
  const hosts = [req.headers.get("host"), firstHeaderValue(req.headers.get("x-forwarded-host"))]
    .filter((h): h is string => Boolean(h))
    .map((h) => h.trim().toLowerCase());
  if (!hosts.length) hosts.push(req.nextUrl.host.toLowerCase());
  if (!hosts.includes(originHost)) {
    return rpcErrorResponse(403, -32000, "Forbidden: Origin does not match Host");
  }
  return null;
}

/** Clients send MCP-Protocol-Version on every request after initialize; an
 *  unsupported revision is a 400 rather than a silent downgrade. */
function checkProtocolVersion(req: NextRequest): NextResponse | null {
  const version = req.headers.get("mcp-protocol-version")?.trim();
  if (!version) return null;
  if ((MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version)) return null;
  return rpcErrorResponse(
    400,
    -32600,
    `Unsupported MCP-Protocol-Version: ${version}. Supported: ${MCP_PROTOCOL_VERSIONS.join(", ")}`
  );
}

/** Media types the Accept header allows, or null when it is absent (simple
 *  clients that send no Accept are let through). q=0 means "not acceptable". */
function acceptedTypes(req: NextRequest): string[] | null {
  const accept = req.headers.get("accept");
  if (!accept?.trim()) return null;
  return accept
    .split(",")
    .map((entry) => {
      const [type, ...params] = entry.split(";").map((p) => p.trim().toLowerCase());
      const q = params.find((p) => p.startsWith("q="))?.slice(2);
      return q !== undefined && Number(q) === 0 ? "" : type;
    })
    .filter(Boolean);
}

function accepts(types: string[], target: string): boolean {
  const [group] = target.split("/");
  return types.includes(target) || types.includes(`${group}/*`) || types.includes("*/*");
}

/** Streamable HTTP POSTs must be able to take both a JSON answer and an SSE
 *  stream; anything narrower that names an Accept gets a 406. */
function checkPostAccept(req: NextRequest): NextResponse | null {
  const types = acceptedTypes(req);
  if (!types) return null;
  if (accepts(types, "application/json") && accepts(types, "text/event-stream")) return null;
  return rpcErrorResponse(
    406,
    -32000,
    "Not Acceptable: Accept must include application/json and text/event-stream"
  );
}

type AuthOutcome = { ctx: McpContext } | { response: NextResponse };

/** Bearer mcp_ token auth, including the per-token rate limit in authenticateMcp. */
async function authenticate(req: NextRequest): Promise<AuthOutcome> {
  const auth = await authenticateMcp(req.headers.get("authorization"), {
    ip: clientIp(req.headers),
    userAgent: req.headers.get("user-agent") ?? undefined,
  });
  if (auth.ok) return { ctx: auth.ctx };
  if (auth.status === 429) {
    return { response: rpcErrorResponse(429, -32002, auth.message, { "retry-after": "60" }) };
  }
  return {
    response: rpcErrorResponse(401, -32001, auth.message, {
      "www-authenticate":
        `Bearer resource_metadata="${publicOrigin(req)}/.well-known/oauth-protected-resource/api/mcp", scope="read"`,
    }),
  };
}

/** True when the body is an initialize request, alone or inside a batch. */
function containsInitialize(body: unknown): boolean {
  const messages = Array.isArray(body) ? body : [body];
  return messages.some(
    (m) =>
      Boolean(m) &&
      typeof m === "object" &&
      (m as { method?: unknown }).method === "initialize" &&
      "id" in (m as Record<string, unknown>)
  );
}

export async function POST(req: NextRequest) {
  const rejected = checkOrigin(req) ?? checkProtocolVersion(req) ?? checkPostAccept(req);
  if (rejected) return rejected;
  const auth = await authenticate(req);
  if ("response" in auth) return auth.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return rpcErrorResponse(400, -32700, "Parse error: body must be JSON");
  }
  try {
    // In the shop's own time zone, like withAuth, so "today" is that shop's today.
    const response = await inShopZone(auth.ctx.businessId, () => handleMcpRequest(auth.ctx, body));
    const headers: Record<string, string> = {};
    if (containsInitialize(body)) headers["mcp-session-id"] = crypto.randomUUID();
    if (response === null) return new NextResponse(null, { status: 202, headers });
    return NextResponse.json(response, { headers });
  } catch (e) {
    console.error("[mcp]", e);
    return rpcErrorResponse(500, -32603, "Internal error");
  }
}

/** Server-initiated stream: this server sends no notifications of its own, so
 *  the stream is heartbeats only, keeping strict clients that open it happy.
 *  A plain GET (browser, health check) gets a 405 explaining the endpoint. */
export async function GET(req: NextRequest) {
  const rejected = checkOrigin(req) ?? checkProtocolVersion(req);
  if (rejected) return rejected;
  const types = acceptedTypes(req);
  if (!types || !accepts(types, "text/event-stream")) {
    return rpcErrorResponse(
      405,
      -32000,
      `${MCP_SERVER_INFO.title} MCP server: POST JSON-RPC 2.0 with Authorization: Bearer mcp_... (create a token in Settings)`,
      { allow: ALLOW }
    );
  }
  const auth = await authenticate(req);
  if ("response" in auth) return auth.response;

  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // Client already gone; the abort/cancel handlers clear the timer.
        }
      };
      send(": connected\n\n");
      heartbeat = setInterval(() => send(": heartbeat\n\n"), 15_000);
      req.signal.addEventListener(
        "abort",
        () => {
          clearInterval(heartbeat);
          try {
            controller.close();
          } catch {
            // Already closed by the runtime.
          }
        },
        { once: true }
      );
    },
    cancel() {
      clearInterval(heartbeat);
    },
  });
  const headers: Record<string, string> = {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  };
  // Stateless, but echo the client's session id so it can correlate the stream.
  const sessionId = req.headers.get("mcp-session-id");
  if (sessionId) headers["mcp-session-id"] = sessionId;
  return new NextResponse(stream, { status: 200, headers });
}

/** Session termination. Stateless, so there is nothing to tear down; any
 *  Mcp-Session-Id is accepted and the answer is always 204 once authed. */
export async function DELETE(req: NextRequest) {
  const rejected = checkOrigin(req) ?? checkProtocolVersion(req);
  if (rejected) return rejected;
  const auth = await authenticate(req);
  if ("response" in auth) return auth.response;
  return new NextResponse(null, { status: 204 });
}
