"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { anonymizePath, sendSentry } from "@/lib/observability";

// Env-gated: renders nothing and sends nothing unless keys are configured.
// PostHog: manual $pageview only — autocapture, session recording and identify
// are never enabled, and no customer/shop data is attached.
// Sentry: window errors only, scrubbed in observability.ts.
const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

export function Analytics() {
  const pathname = usePathname();
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (!POSTHOG_KEY || !pathname || lastPath.current === pathname) return;
    lastPath.current = pathname;
    let distinctId = sessionStorage.getItem("ph-anon");
    if (!distinctId) {
      distinctId = crypto.randomUUID();
      sessionStorage.setItem("ph-anon", distinctId);
    }
    fetch(`${POSTHOG_HOST.replace(/\/$/, "")}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        api_key: POSTHOG_KEY,
        event: "$pageview",
        distinct_id: distinctId,
        properties: { $current_url: anonymizePath(pathname), $pathname: anonymizePath(pathname) },
      }),
    }).catch(() => {});
  }, [pathname]);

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
