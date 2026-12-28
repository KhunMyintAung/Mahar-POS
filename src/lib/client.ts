"use client";

// Small fetch wrapper for the app's own API. Throws Error with a friendly message.

import { getNetMode } from "./netMode";
import { deviceFetch, isDeviceShop } from "./device";
import { dedupeInflight, mutationKey } from "./inflight";

export class ApiClientError extends Error {
  constructor(message: string, public status: number, public details?: unknown) {
    super(message);
  }
}

/** When this page last changed something on the server. A read that follows a change
 *  (the list a create/adjust just refreshed) must not be answered from the service
 *  worker's kept copy, which still holds the data from before the change — that is
 *  how a created item or customer stayed invisible until a manual reload. */
let lastMutationAt = 0;

export function api<T = unknown>(
  path: string,
  /** timeoutMs: give up after this long; the failure is then a network error (TypeError). */
  opts?: { method?: string; body?: unknown; timeoutMs?: number }
): Promise<T> {
  const method = opts?.method ?? "GET";
  // A double tap on Save/Collect sends the identical change twice while the
  // first is still in flight: join that send instead of recording it twice.
  if (method !== "GET") return dedupeInflight(mutationKey(method, path, opts?.body), () => apiOnce<T>(path, opts));
  return apiOnce<T>(path, opts);
}

async function apiOnce<T = unknown>(
  path: string,
  opts?: { method?: string; body?: unknown; timeoutMs?: number }
): Promise<T> {
  const method = opts?.method ?? "GET";
  const headers: Record<string, string> = {};
  if (opts?.body !== undefined) headers["content-type"] = "application/json";
  // Unless the till is set to online only, a read is kept by the service worker so the app
  // still opens, with the last data it had, when the internet is gone: in sync mode the
  // network is asked first (briefly), in offline mode the kept copy answers at once.
  const mode = getNetMode();
  if (method === "GET" && Date.now() - lastMutationAt < 30_000) {
    // Just changed something: ask the server itself, never the kept copy
    // (public/sw.js lets x-mahar-fresh requests straight through).
    headers["x-mahar-fresh"] = "1";
  } else if (method === "GET" && mode !== "online") {
    headers["x-mahar-offline"] = mode === "offline" ? "cache" : "1";
  }
  const controller = opts?.timeoutMs ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), opts!.timeoutMs) : undefined;
  let res: Response;
  try {
    // A shop kept on this device only: its own engine answers, never the server.
    res = isDeviceShop() ? await deviceFetch(method, path, opts?.body) : await fetch(path, {
      method,
      headers,
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
      signal: controller?.signal,
    });
  } catch (error) {
    if (controller?.signal.aborted) throw new TypeError("The connection is too slow");
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (res.status === 401 && typeof window !== "undefined" && !location.pathname.startsWith("/login")) {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the signed-out state
    location.href = "/login";
    throw new ApiClientError("Not signed in", 401);
  }
  const data = await res.json().catch(() => null);
  if (method !== "GET" && res.ok && data?.ok) lastMutationAt = Date.now();
  if (!res.ok || !data?.ok) {
    const msg = data?.error ?? `Request failed (${res.status})`;
    const detail = Array.isArray(data?.details)
      ? ": " + data.details.map((d: { message: string }) => d.message).join(", ")
      : "";
    throw new ApiClientError(msg + detail, res.status, data?.details);
  }
  return data.data as T;
}
