import { requestUserAgent } from "@/lib/requestContext";
import { NextRequest, NextResponse } from "next/server";
import { authenticateMcp } from "@/lib/mcp/auth";
import { BOT_ENDPOINTS, handleBotRequest } from "@/lib/mcp/bot";
import { inShopZone } from "@/lib/shopZone";
import { clientIp } from "@/lib/client-ip";

/** Shared Bot API plumbing: same mcp_ bearer token (or x-api-key), same
 *  scopes/branches/rate limit as MCP. See src/lib/mcp/bot.ts and docs/MCP.md. */

function errorJson(status: number, code: string, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

export async function botRoute(req: NextRequest, endpoint: string) {
  const auth = await authenticateMcp(req.headers, {
    ip: clientIp(req.headers),
    userAgent: requestUserAgent(req.headers),
  });
  if (!auth.ok) {
    return errorJson(
      auth.status,
      auth.status === 429 ? "rate_limited" : "unauthorized",
      auth.message,
      auth.status === 429 ? { "retry-after": "60" } : undefined
    );
  }
  let body: unknown;
  if (req.method === "POST") {
    try {
      body = await req.json();
    } catch {
      return errorJson(400, "invalid_json", "Body must be JSON");
    }
    // Webhook platforms retry; Idempotency-Key is the sale's clientRef.
    const idempotencyKey = req.headers.get("idempotency-key")?.trim();
    if (
      endpoint === "sale" &&
      idempotencyKey &&
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      !(body as Record<string, unknown>).clientRef
    ) {
      body = { ...(body as Record<string, unknown>), clientRef: idempotencyKey };
    }
  }
  try {
    const result = await inShopZone(auth.ctx.businessId, () =>
      handleBotRequest(auth.ctx, endpoint, { query: req.nextUrl.searchParams, body })
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (e) {
    console.error("[bot]", e);
    return errorJson(500, "internal", "Internal error");
  }
}

/** GET /api/bot — endpoint index for bot builders; also a token check. */
export async function botIndex(req: NextRequest) {
  const auth = await authenticateMcp(req.headers, {
    ip: clientIp(req.headers),
    userAgent: requestUserAgent(req.headers),
  });
  if (!auth.ok) {
    return errorJson(auth.status, auth.status === 429 ? "rate_limited" : "unauthorized", auth.message);
  }
  return NextResponse.json({
    name: "Mahar POS Bot API",
    token: auth.ctx.tokenName,
    scopes: auth.ctx.scopes,
    branchIds: auth.ctx.branchIds,
    auth: "Authorization: Bearer mcp_... (or x-api-key: mcp_...)",
    endpoints: BOT_ENDPOINTS,
  });
}
