import { describe, expect, it, vi } from "vitest";
import { clientRefSchema, idempotencyKey, isDuplicateAttempt } from "@/lib/idempotencyKey";
import { dedupeInflight, mutationKey, newClientRef } from "@/lib/inflight";

describe("idempotency keys", () => {
  it("namespaces by kind and business so refs never collide across transactions or shops", () => {
    const ref = "attempt-1234";
    expect(idempotencyKey("purchase.create", "biz1", ref)).toBe("api:purchase.create:biz1:attempt-1234");
    expect(idempotencyKey("credit.collect", "biz1", ref)).not.toBe(idempotencyKey("purchase.create", "biz1", ref));
    expect(idempotencyKey("purchase.create", "biz2", ref)).not.toBe(idempotencyKey("purchase.create", "biz1", ref));
    expect(idempotencyKey("purchase.create", "biz1", ref)).toBe(idempotencyKey("purchase.create", "biz1", ref));
  });

  it("accepts a missing ref (older clients) and a uuid, rejects a too-short ref", () => {
    expect(clientRefSchema.parse(undefined)).toBeUndefined();
    expect(clientRefSchema.parse("123e4567-e89b-12d3-a456-426614174000")).toBeTruthy();
    expect(() => clientRefSchema.parse("short")).toThrow();
  });

  it("recognises the racing-duplicate unique-key error only", () => {
    expect(isDuplicateAttempt({ code: "P2002" })).toBe(true);
    expect(isDuplicateAttempt({ code: "P2025" })).toBe(false);
    expect(isDuplicateAttempt(new Error("nope"))).toBe(false);
    expect(isDuplicateAttempt(null)).toBe(false);
  });
});

describe("double-tap guard", () => {
  it("joins an identical in-flight mutation instead of sending it twice", async () => {
    const run = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return "recorded";
    });
    const key = mutationKey("POST", "/api/v1/receivables/x/payments", { amount: "5000", clientRef: "a" });
    const [a, b] = await Promise.all([dedupeInflight(key, run), dedupeInflight(key, run)]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(a).toBe("recorded");
    expect(b).toBe("recorded");
  });

  it("allows the same change again after it settles, and different changes in parallel", async () => {
    const run = vi.fn(async () => "ok");
    const key = mutationKey("POST", "/api/v1/billers/txns", { faceAmount: "1000" });
    await dedupeInflight(key, run);
    await dedupeInflight(key, run);
    expect(run).toHaveBeenCalledTimes(2);
    expect(mutationKey("POST", "/x", { a: 1 })).not.toBe(mutationKey("POST", "/x", { a: 2 }));
    expect(mutationKey("POST", "/x", { a: 1 })).not.toBe(mutationKey("PATCH", "/x", { a: 1 }));
  });

  it("a failed send does not block the retry", async () => {
    const key = mutationKey("POST", "/api/v1/purchases", { clientRef: "retry-me" });
    await expect(dedupeInflight(key, async () => { throw new Error("lost reply"); })).rejects.toThrow("lost reply");
    await expect(dedupeInflight(key, async () => "recorded once")).resolves.toBe("recorded once");
  });

  it("newClientRef gives a fresh long-enough ref each time", () => {
    const a = newClientRef();
    const b = newClientRef();
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a).not.toBe(b);
    expect(clientRefSchema.parse(a)).toBe(a);
  });
});
