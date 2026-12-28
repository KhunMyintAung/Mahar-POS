"use client";

import { useRef } from "react";
import { newClientRef } from "./inflight";

/** One transaction form's attempt reference: created on first submit, kept
 *  across retries (lost reply, weak line) so the server records it once,
 *  and cleared after success so the next transaction gets a fresh one.
 *  Changing the form after a failed attempt should also clear it — call
 *  `reset()` where the form resets. */
export function useAttemptRef() {
  const ref = useRef<string | null>(null);
  return {
    clientRef: () => (ref.current ??= newClientRef()),
    reset: () => { ref.current = null; },
  };
}
