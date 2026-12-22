import { after, NextRequest, NextResponse } from "next/server";
import { authenticateMcp, MCP_RATE_LIMIT, rateLimitHeaders, type McpRateLimitStatus } from "@/lib/mcp/auth";
import { handleMcpRequest, isSupportedProtocolVersion, MCP_PROTOCOL_VERSIONS, MCP_SERVER_INFO } from "@/lib/mcp/server";
import { structuredError, type McpErrorCode } from "@/lib/mcp/errors";
import type { McpContext } from "@/lib/mcp/types";
import { inShopZone } from "@/lib/shopZone";
import { clientIp } from "@/lib/client-ip";

/** The MCP endpoint (Streamable HTTP): POST JSON-RPC 2.0 with a per-shop bearer
 *  token created in Settings. No session cookie is read here — the token alone
 *  decides the business, scopes and branches. The server itself is stateless:
 *  initialize issues an Mcp-Session-Id for clients that track one, and any
 *  session id a client sends back (or none) is accepted as-is. GET with an SSE
 *  Accept opens a heartbeat stream; DELETE ends a session. Every response is
 *  Cache-Control: no-store, carries x-request-id, and (once a token is known)
 *  RateLimit-Limit/-Remaining/-Reset. See docs/MCP.md. */

export const dynamic = "force-dynamic";

const ALLOW = "POST, GET, DELETE";

/** Headers every MCP response carries, whatever the outcome. */
function baseHeaders(requestId: string, rateLimit?: McpRateLimitStatus): Record<string, string> {
  return {
    "cache-control": "no-store",
    "x-request-id": requestId,
    // Before auth there is no per-token state; still advertise the limit.
    ...(rateLimit ? rateLimitHeaders(rateLimit) : { "ratelimit-limit": String(MCP_RATE_LIMIT) }),
  };
}

function rpcErrorResponse(
  status: number,
  code: number,
  message: string,
  requestId: string,
  options?: {
    errorCode?: McpErrorCode;
    headers?: Record<string, string>;
    rateLimit?: McpRateLimitStatus;
    retryable?: boolean;
    details?: Record<string, unknown>;
  }
) {
  const error = structuredError(options?.errorCode ?? "INVALID_REQUEST", message, requestId, {
    retryable: options?.retryable,
    details: options?.details,
  });
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code, message, data: { error } } },
    { status, headers: { ...baseHeaders(requestId, options?.rateLimit), ...options?.headers } }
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
function checkOrigin(req: NextRequest, requestId: string): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return rpcErrorResponse(403, -32000, "Forbidden: unrecognized Origin header", requestId, {
      errorCode: "FORBIDDEN",
    });
  }
  const hosts = [req.headers.get("host"), firstHeaderValue(req.headers.get("x-forwarded-host"))]
    .filter((h): h is string => Boolean(h))
    .map((h) => h.trim().toLowerCase());
  if (!hosts.length) hosts.push(req.nextUrl.host.toLowerCase());
  if (!hosts.includes(originHost)) {
    return rpcErrorResponse(403, -32000, "Forbidden: Origin does not match Host", requestId, {
      errorCode: "FORBIDDEN",
    });
  }
  return null;
}

/** MCP-Protocol-Version, when sent, must name a revision this server speaks;
 *  anything else is a 400 JSON-RPC error (per the Streamable HTTP spec) rather
 *  than silently answering in a dialect the client did not ask for. Clients
 *  that send no header (older/simple ones) pass through — initialize still
 *  negotiates the version in-band. */
function checkProtocolVersion(req: NextRequest, requestId: string): NextResponse | null {
  const version = req.headers.get("mcp-protocol-version")?.trim();
  if (!version || isSupportedProtocolVersion(version)) return null;
  return rpcErrorResponse(
    400,
    -32600,
    `Unsupported MCP-Protocol-Version: ${version}. Supported: ${MCP_PROTOCOL_VERSIONS.join(", ")}`,
    requestId,
    {
      errorCode: "INVALID_REQUEST",
      details: { protocolVersion: version, supported: [...MCP_PROTOCOL_VERSIONS] },
    }
  );
}

/** Guards that run before auth, in order. */
function checkPreAuth(req: NextRequest, requestId: string): NextResponse | null {
  return checkOrigin(req, requestId) ?? checkProtocolVersion(req, requestId);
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

/** POST answers are plain JSON (never SSE-only), so a client that accepts
 *  JSON alone — Grok/xAI remote MCP tools do — works; the spec's
 *  json+SSE Accept works too. Only an Accept that allows neither is a 406. */
function checkPostAccept(req: NextRequest, requestId: string): NextResponse | null {
  const types = acceptedTypes(req);
  if (!types) return null;
  if (accepts(types, "application/json") || accepts(types, "text/event-stream")) return null;
  return rpcErrorResponse(
    406,
    -32000,
    "Not Acceptable: Accept must include application/json (answers are JSON) or text/event-stream",
    requestId
  );
}

type AuthOutcome =
  | { ctx: McpContext; rateLimit: McpRateLimitStatus }
  | { response: NextResponse };

/** Bearer mcp_ token auth, including the per-token rate limit in authenticateMcp. */
async function authenticate(req: NextRequest, requestId: string): Promise<AuthOutcome> {
  const auth = await authenticateMcp(req.headers, {
    ip: clientIp(req.headers),
    userAgent: req.headers.get("user-agent") ?? undefined,
  });
  if (auth.ok) return { ctx: auth.ctx, rateLimit: auth.rateLimit };
  if (auth.status === 429) {
    return {
      response: rpcErrorResponse(429, -32002, auth.message, requestId, {
        errorCode: "RATE_LIMITED",
        retryable: true,
        rateLimit: auth.rateLimit,
        headers: { "retry-after": String(auth.rateLimit?.retryAfterSeconds ?? 60) },
      }),
    };
  }
  return {
    response: rpcErrorResponse(401, -32001, auth.message, requestId, {
      errorCode: "AUTHENTICATION_REQUIRED",
      headers: {
        "www-authenticate":
          `Bearer resource_metadata="${publicOrigin(req)}/.well-known/oauth-protected-resource/api/mcp", scope="read"`,
      },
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

/** Send queued PostHog MCP analytics events once the response is out, so a
 *  request that ends the process's work never leaves them in the queue. */
function flushMcpAnalytics() {
  try {
    after(async () => {
      try {
        const { getPostHogServer } = await import("@/lib/posthogServer");
        await getPostHogServer()?.flush();
      } catch {
        // Analytics must never affect the MCP response.
      }
    });
  } catch {
    // after() is unavailable outside a request scope.
  }
}

export async function POST(req: NextRequest) {
  const requestId = crypto.randomUUID();
  const rejected = checkPreAuth(req, requestId) ?? checkPostAccept(req, requestId);
  if (rejected) return rejected;
  const auth = await authenticate(req, requestId);
  if ("response" in auth) return auth.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return rpcErrorResponse(400, -32700, "Parse error: body must be JSON", requestId, {
      rateLimit: auth.rateLimit,
    });
  }
  try {
    // In the shop's own time zone, like withAuth, so "today" is that shop's today.
    const response = await inShopZone(auth.ctx.businessId, () =>
      handleMcpRequest(auth.ctx, body, undefined, {
        requestId,
        protocolVersion: req.headers.get("mcp-protocol-version")?.trim() || undefined,
        sessionId: req.headers.get("mcp-session-id")?.trim() || undefined,
      })
    );
    flushMcpAnalytics();
    const headers = baseHeaders(requestId, auth.rateLimit);
    // Stateless, but issue a session id on initialize for clients that track
    // one, and echo the client's own id back when it sends one.
    if (containsInitialize(body)) headers["mcp-session-id"] = crypto.randomUUID();
    else {
      const sessionId = req.headers.get("mcp-session-id");
      if (sessionId) headers["mcp-session-id"] = sessionId;
    }
    if (response === null) return new NextResponse(null, { status: 202, headers });
    return NextResponse.json(response, { headers });
  } catch (e) {
    console.error("[mcp]", e);
    return rpcErrorResponse(500, -32603, "Internal error", requestId, {
      errorCode: "INTERNAL_ERROR",
      rateLimit: auth.rateLimit,
    });
  }
}

/** Server-initiated stream: this server sends no notifications of its own, so
 *  the stream is heartbeats only, keeping strict clients that open it happy.
 *  A plain GET (browser, health check) gets a 405 explaining the endpoint. */
export async function GET(req: NextRequest) {
  const requestId = crypto.randomUUID();
  const rejected = checkPreAuth(req, requestId);
  if (rejected) return rejected;
  const types = acceptedTypes(req);
  if (!types || !accepts(types, "text/event-stream")) {
    return rpcErrorResponse(
      405,
      -32000,
      `${MCP_SERVER_INFO.title} MCP server: POST JSON-RPC 2.0 with Authorization: Bearer mcp_... (create a token in Settings)`,
      requestId,
      { headers: { allow: ALLOW } }
    );
  }
  const auth = await authenticate(req, requestId);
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
    ...baseHeaders(requestId, auth.rateLimit),
    "content-type": "text/event-stream",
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
  const requestId = crypto.randomUUID();
  const rejected = checkPreAuth(req, requestId);
  if (rejected) return rejected;
  const auth = await authenticate(req, requestId);
  if ("response" in auth) return auth.response;
  return new NextResponse(null, { status: 204, headers: baseHeaders(requestId, auth.rateLimit) });
}
