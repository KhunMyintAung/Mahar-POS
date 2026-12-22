"use client";

import { useEffect } from "react";
import { sendSentry } from "@/lib/observability";

// Env-gated: renders nothing and sends nothing unless keys are configured.
// PostHog is initialized in src/instrumentation-client.ts (pageviews included).
// Sentry: window errors only, scrubbed in observability.ts.
const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

export function Analytics() {
  useEffect(() => {
    if (!SENTRY_DSN) return;
    const onError = (e: ErrorEvent) => void sendSentry(SENTRY_DSN, e.error ?? e.message, "client", location.pathname);
    const onRejection = (e: PromiseRejectionEvent) => void sendSentry(SENTRY_DSN, e.reason, "client", location.pathname);
    addEventListener("error", onError);
    addEventListener("unhandledrejection", onRejection);
    return () => {
      removeEventListener("error", onError);
      removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
