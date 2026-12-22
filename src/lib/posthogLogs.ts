import { after } from "next/server";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";

// PostHog Logs (OpenTelemetry over OTLP/HTTP). Only the lines written through logServer() below
// are exported - the app's own console output and existing loggers are NOT sent. To export more,
// call logServer() from the place that logs (or route an existing logger's output into it).
//
// The provider is built lazily on first use, so boot and build never wait on PostHog, and a
// missing token or package turns every call into a no-op.
let providerPromise: Promise<LoggerProvider | null> | null = null;

function getProvider(): Promise<LoggerProvider | null> {
  providerPromise ??= (async () => {
    const token = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim().replace(/\/+$/, "");
    if (!token || !host) {
      if (process.env.NODE_ENV !== "production") {
        const missing = !token ? "NEXT_PUBLIC_POSTHOG_KEY" : "NEXT_PUBLIC_POSTHOG_HOST";
        console.warn(`${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`);
      }
      return null;
    }
    const [{ BatchLogRecordProcessor, LoggerProvider }, { OTLPLogExporter }, { resourceFromAttributes }] = await Promise.all([
      import("@opentelemetry/sdk-logs"),
      import("@opentelemetry/exporter-logs-otlp-http"),
      import("@opentelemetry/resources"),
    ]);
    return new LoggerProvider({
      resource: resourceFromAttributes({ "service.name": "mahar-pos" }),
      processors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${host}/i/v1/logs`,
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            timeoutMillis: 3000,
          }),
        }),
      ],
    });
  })().catch(() => null);
  return providerPromise;
}

type Level = "info" | "warn" | "error";
// OpenTelemetry severity numbers (INFO=9, WARN=13, ERROR=17).
const SEVERITY: Record<Level, number> = { info: 9, warn: 13, error: 17 };

/** Sends one purpose-written log line to PostHog Logs from a route handler. Attach only ids and
 *  counts (never secrets, request bodies or personal data); pass the signed-in user's id as
 *  `posthogDistinctId` to link the line to their person. Never throws, never blocks the response. */
export function logServer(level: Level, body: string, attributes: Record<string, string | number | boolean | undefined> = {}) {
  try {
    const clean = Object.fromEntries(Object.entries(attributes).filter(([, v]) => v !== undefined)) as Record<string, string | number | boolean>;
    const sent = getProvider().then((provider) => {
      if (!provider) return null;
      provider.getLogger("mahar-pos-posthog").emit({
        body,
        severityNumber: SEVERITY[level],
        severityText: level.toUpperCase(),
        attributes: clean,
      });
      return provider;
    });
    const flush = async () => {
      const provider = await sent.catch(() => null);
      await provider?.forceFlush().catch(() => {});
    };
    try {
      after(flush);
    } catch {
      void flush();
    }
  } catch {
    // Logging must never break the request.
  }
}
