import posthog from "posthog-js";

// Leave a missing token unset and the client uninitialized rather than passing an empty or placeholder key.
const token = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();

if (token) {
  posthog.init(token, {
    // Same-origin proxy (see rewrites in next.config.ts) so ad blockers do not drop events.
    api_host: "/ingest",
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.includes("eu.") ? "https://eu.posthog.com" : "https://us.posthog.com",
    defaults: "2026-08-30",
    // Captures unhandled exceptions for Error Tracking.
    capture_exceptions: true,
    // Same-origin API calls carry X-POSTHOG-DISTINCT-ID / X-POSTHOG-SESSION-ID so server code can attribute to the same person.
    tracing_headers: [window.location.hostname],
    debug: process.env.NODE_ENV === "development",
  });
} else if (process.env.NODE_ENV === "development") {
  console.error("NEXT_PUBLIC_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_KEY is configured");
}
