import type { NextConfig } from "next";
import path from "node:path";

// Optional PostHog/Sentry hosts join connect-src only when configured.
const observabilityHosts = [
  process.env.NEXT_PUBLIC_POSTHOG_KEY
    ? (process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com")
    : "",
  process.env.NEXT_PUBLIC_SENTRY_DSN
    ? (() => { try { return new URL(process.env.NEXT_PUBLIC_SENTRY_DSN).origin; } catch { return ""; } })()
    : "",
].filter(Boolean).join(" ");

// PostHog proxy follows the region in NEXT_PUBLIC_POSTHOG_HOST: us.i.posthog.com or eu.i.posthog.com
const posthogApiHost = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com").hostname; } catch { return "us.i.posthog.com"; }
})();
const posthogAssetHost = posthogApiHost.replace(".i.posthog.com", "-assets.i.posthog.com");

const nextConfig: NextConfig = {
  output: "standalone",
  // Required so PostHog's trailing-slash API requests are not redirected
  skipTrailingSlashRedirect: true,
  rewrites: async () => [
    { source: "/ingest/static/:path*", destination: `https://${posthogAssetHost}/static/:path*` },
    { source: "/ingest/array/:path*", destination: `https://${posthogAssetHost}/array/:path*` },
    { source: "/ingest/:path*", destination: `https://${posthogApiHost}/:path*` },
  ],
  // A 1 GB VPS runs out of memory in the build's type-check step. Types are checked with
  // `tsc` before deploying, so a server build may set NEXT_SKIP_TYPECHECK=1 to skip it there.
  typescript: {
    ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === "1",
  },
  outputFileTracingRoot: path.resolve(process.cwd()),
  turbopack: {
    root: path.resolve(process.cwd()),
  },
  headers: async () => [
    {
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
      ],
    },
    {
      source: "/manifest.webmanifest",
      headers: [
        { key: "Cache-Control", value: "no-cache, must-revalidate" },
      ],
    },
    {
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        // React dev mode needs eval(); send the strict CSP only in production
        ...(process.env.NODE_ENV === "production"
          ? [{
              key: "Content-Security-Policy",
              value:
                // Google's sign-in button loads its script, style and frame from accounts.google.com/gsi.
                // 'wasm-unsafe-eval' lets the device engine (This device only shops) compile its
                // database (WebAssembly); it allows no JavaScript eval.
                `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:; font-src 'self' data:; connect-src 'self' https://accounts.google.com/gsi/ ${observabilityHosts}; worker-src 'self' blob:; frame-src https://www.openstreetmap.org https://accounts.google.com/gsi/`,
            }]
          : []),
      ],
    },
  ],
};

export default nextConfig;
