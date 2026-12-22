// Runs once when the server starts (Next.js instrumentation). Starts the minute ticker
// that sends each shop's daily Telegram report at the time it chose. Only in the
// production server, so a developer's machine never messages a shop. BACKGROUND_JOBS=off
// keeps it quiet on a copy being tested on another server (a move), so shops get one report.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production" && process.env.BACKGROUND_JOBS !== "off") {
    const { startReportScheduler } = await import("./lib/reportScheduler");
    startReportScheduler();
  }
}

// Optional Sentry (server errors), env-gated: no-op without SENTRY_DSN.
export async function onRequestError(error: unknown, request: { path?: string; method?: string }) {
  // PostHog Error Tracking for errors Next.js reports (Server Components, route handlers, server actions).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureServerException } = await import("./lib/posthogServer");
    await captureServerException(error, { path: request?.path, method: request?.method });
  }
  const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  const { sendSentry } = await import("./lib/observability");
  await sendSentry(dsn, error, "server", request?.path);
}
