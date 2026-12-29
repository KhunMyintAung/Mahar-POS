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

const nextConfig: NextConfig = {
  output: "standalone",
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
        // Ask Chrome for the exact device model/platform: its reduced
        // User-Agent ("Android 10; K") hides the model, and the admin
        // activity log must show which device really signed in.
        { key: "Accept-CH", value: "Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List" },
        { key: "Critical-CH", value: "Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version-List" },
        { key: "Permissions-Policy", value: "ch-ua-model=(self), ch-ua-platform=(self), ch-ua-platform-version=(self), ch-ua-full-version-list=(self)" },
        // React dev mode needs eval(); send the strict CSP only in production
        ...(process.env.NODE_ENV === "production"
          ? [{
              key: "Content-Security-Policy",
              value:
                // Google's sign-in button loads its script, style and frame from accounts.google.com/gsi.
                // 'wasm-unsafe-eval' lets the device engine (This device only shops) compile its
                // database (WebAssembly); it allows no JavaScript eval.
                `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://accounts.google.com/gsi/ ${observabilityHosts}; frame-src https://www.openstreetmap.org https://accounts.google.com/gsi/`,
            }]
          : []),
      ],
    },
  ],
};

export default nextConfig;
