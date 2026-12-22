import { PostHogMCP } from "@posthog/mcp";
import { after } from "next/server";

// PostHogMCP is a drop-in posthog-node PostHog subclass, so the same client also feeds the
// MCP endpoint's $mcp_* analytics (src/lib/mcp/server.ts).
let posthogServer: PostHogMCP | null = null;

// Server-side PostHog client (Node.js runtime). Returns null when no token is configured so a
// missing PostHog setup never breaks the app.
export function getPostHogServer(): PostHogMCP | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("NEXT_PUBLIC_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_KEY is configured");
    }
    return null;
  }
  posthogServer ??= new PostHogMCP(token, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || undefined,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2000,
    fetchRetryCount: 0,
    // Uncaught exceptions and unhandled rejections; the edge runtime cannot register process listeners.
    enableExceptionAutocapture: process.env.NEXT_RUNTIME === "nodejs",
  });
  return posthogServer;
}

// Records a business event from a route handler, attributed to the signed-in user (distinctId is
// the Prisma user id, the same id the browser identifies with). The browser's session id, when the
// request carries one, ties the event to that session. Never throws and never delays the response:
// the send is flushed after the response goes out.
export function captureServerEvent(
  req: Request | undefined,
  distinctId: string,
  event: string,
  properties?: Record<string, unknown>,
) {
  try {
    const posthog = getPostHogServer();
    if (!posthog) return;
    const sessionId = req?.headers.get("x-posthog-session-id");
    posthog.capture({
      distinctId,
      event,
      properties: { ...properties, ...(sessionId ? { $session_id: sessionId } : {}) },
    });
    const flush = () => posthog.flush().catch(() => {});
    try {
      after(flush);
    } catch {
      void flush();
    }
  } catch {
    // Analytics must never break the request.
  }
}

// Sends an error Next.js reports from a Server Component, route handler or server action.
export async function captureServerException(error: unknown, properties?: Record<string, unknown>) {
  try {
    const posthog = getPostHogServer();
    if (!posthog) return;
    posthog.captureException(error, { properties });
    await posthog.flush().catch(() => {});
  } catch {
    // Error reporting must never break the request.
  }
}
