import { describe, expect, it } from "vitest";
import { anonymizePath, scrubText, sentryEnvelopeUrl } from "@/lib/observability";

describe("observability privacy", () => {
  it("anonymizes ids in paths", () => {
    expect(anonymizePath("/items/123")).toBe("/items/:id");
    expect(anonymizePath("/shop/mahar-shwe-mobile")).toBe("/shop/mahar-shwe-mobile");
    expect(anonymizePath("/x/550e8400-e29b-41d4-a716-446655440000")).toBe("/x/:id");
  });
  it("scrubs PII from error text", () => {
    const out = scrubText("fail for a@b.com phone 09778394052 token=abc123");
    expect(out).not.toContain("a@b.com");
    expect(out).not.toContain("09778394052");
    expect(out).not.toContain("abc123");
  });
  it("builds sentry envelope url, rejects junk", () => {
    expect(sentryEnvelopeUrl("https://key@o1.ingest.sentry.io/42")).toContain("/api/42/envelope/");
    expect(sentryEnvelopeUrl("not a url")).toBeNull();
  });
});
