import { NextRequest, NextResponse } from "next/server";
import { authenticateMcp } from "@/lib/mcp/auth";
import { handleMcpRequest, MCP_SERVER_INFO } from "@/lib/mcp/server";
import { inShopZone } from "@/lib/shopZone";
import { clientIp } from "@/lib/client-ip";

/** The MCP endpoint (Streamable HTTP, stateless): POST JSON-RPC 2.0 with a per-shop
 *  bearer token created in Settings. No session cookie is read here — the token alone
 *  decides the business, scopes and branches. See docs/MCP.md. */

function rpcErrorResponse(status: number, code: number, message: string, headers?: Record<string, string>) {
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers }
  );
}

export async function POST(req: NextRequest) {
  const auth = await authenticateMcp(req.headers.get("authorization"), {
    ip: clientIp(req.headers),
    userAgent: req.headers.get("user-agent") ?? undefined,
  });
  if (!auth.ok) {
    return rpcErrorResponse(auth.status, auth.status === 429 ? -32002 : -32001, auth.message, {
      "www-authenticate": 'Bearer realm="mahar-pos-mcp"',
    });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return rpcErrorResponse(400, -32700, "Parse error: body must be JSON");
  }
  try {
    // In the shop's own time zone, like withAuth, so "today" is that shop's today.
    const response = await inShopZone(auth.ctx.businessId, () => handleMcpRequest(auth.ctx, body));
    if (response === null) return new NextResponse(null, { status: 202 });
    return NextResponse.json(response);
  } catch (e) {
    console.error("[mcp]", e);
    return rpcErrorResponse(500, -32603, "Internal error");
  }
}

/** No server-initiated stream: this server is stateless request/response only. */
export async function GET() {
  return rpcErrorResponse(
    405,
    -32000,
    `${MCP_SERVER_INFO.title} MCP server: POST JSON-RPC 2.0 with Authorization: Bearer mcp_... (create a token in Settings)`,
    { allow: "POST" }
  );
}

export const DELETE = GET;
