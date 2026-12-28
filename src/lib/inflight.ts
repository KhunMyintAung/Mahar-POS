/** Double-tap guard for the client: the same change sent again while the first
 *  send is still in flight (a double click, an impatient second tap on a slow
 *  line) joins the first send instead of becoming a second transaction.
 *  Once it settles, the same change may be sent again on purpose. */

const inflight = new Map<string, Promise<unknown>>();

export function dedupeInflight<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = run().finally(() => {
    if (inflight.get(key) === promise) inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
}

/** Key for one mutation call: same method, path and body = same attempt. */
export function mutationKey(method: string, path: string, body: unknown): string {
  return `${method} ${path} ${body === undefined ? "" : JSON.stringify(body)}`;
}

/** A fresh attempt reference for one transaction form. The form keeps it
 *  until the save succeeds (see the attempt refs in the pages), so a retry
 *  after a lost reply reuses it and the server records the sale/purchase/
 *  collection once. */
export function newClientRef(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `ref-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
