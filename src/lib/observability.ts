// Optional PostHog analytics + Sentry error tracking (free tiers), env-gated.
// No-op unless the keys are set. Privacy first: pageviews only (no autocapture,
// no identify, no form/click capture), paths are anonymized, and error text is
// scrubbed of emails/phones/tokens before it leaves the browser or server.
// Lightweight HTTP APIs instead of the full SDKs keep the 1 GB VPS build small.

export function anonymizePath(pathname: string): string {
  return pathname
    .split("/")
    .map((seg) =>
      /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg) || /^\d+$/.test(seg) || seg.length > 24
        ? ":id"
        : seg,
    )
    .join("/") || "/";
}

export function scrubText(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[phone]")
    .replace(/(token|secret|password|authorization)[=: ]+\S+/gi, "$1=[redacted]")
    .slice(0, 500);
}

export function sentryEnvelopeUrl(dsn: string): string | null {
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/\//g, "");
    if (!u.username || !projectId) return null;
    return `${u.protocol}//${u.host}/api/${projectId}/envelope/?sentry_key=${u.username}&sentry_version=7`;
  } catch {
    return null;
  }
}

export function sentryEvent(error: unknown, source: "client" | "server", path?: string) {
  const err = error instanceof Error ? error : new Error(String(error));
  return {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    environment: process.env.NODE_ENV ?? "production",
    tags: { source },
    exception: {
      values: [{ type: err.name || "Error", value: scrubText(err.message || "Unknown error") }],
    },
    ...(path ? { request: { url: anonymizePath(path) } } : {}),
  };
}

export async function sendSentry(dsn: string, error: unknown, source: "client" | "server", path?: string) {
  const url = sentryEnvelopeUrl(dsn);
  if (!url) return;
  const event = sentryEvent(error, source, path);
  const body = `${JSON.stringify({ event_id: event.event_id })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}`;
  await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-sentry-envelope" }, body, keepalive: true }).catch(() => {});
}
