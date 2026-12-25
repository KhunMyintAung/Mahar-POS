// The request being served — its IP and browser — so every audit row can say
// where the action came from without each service passing it along by hand.

import * as asyncHooks from "node:async_hooks";

// The device engine (a shop kept in the browser) is built without async_hooks;
// there is no request there, so the context is simply absent.
const Storage = (asyncHooks as { AsyncLocalStorage?: typeof asyncHooks.AsyncLocalStorage }).AsyncLocalStorage;

export interface RequestInfo {
  ip?: string;
  userAgent?: string;
}

const store = Storage ? new Storage<RequestInfo>() : null;

/** The caller's IP: the first address a proxy forwarded, else the proxy's own. */
export function requestIp(headers: Headers): string | undefined {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || undefined;
}

export function requestInfo(headers: Headers): RequestInfo {
  return {
    ip: requestIp(headers),
    userAgent: headers.get("user-agent") ?? undefined,
  };
}

/** Runs fn with this request's IP/browser readable by audit(). */
export function inRequestContext<T>(info: RequestInfo, fn: () => Promise<T>): Promise<T> {
  if (!store) return fn();
  return store.run(info, fn);
}

export function currentRequest(): RequestInfo | undefined {
  return store?.getStore();
}
