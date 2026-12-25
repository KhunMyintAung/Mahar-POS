import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { audit } from "@/lib/audit";
import { inRequestContext } from "@/lib/requestContext";

describe("audit request context", () => {
  it("stamps the serving request's IP and browser on the row", async () => {
    const create = vi.fn(async (args: { data: Record<string, unknown> }) => args.data);
    const db = { auditLog: { create } } as never;
    await inRequestContext(
      { ip: "203.0.113.7", userAgent: "Mozilla/5.0 (Linux; Android 14; Redmi Note 8 Pro) Chrome/131.0.0.0" },
      () => audit(db, { businessId: "b1", userId: "u1", action: "CREATE", module: "sale" })
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ip: "203.0.113.7",
        userAgent: expect.stringContaining("Redmi Note 8 Pro"),
      }),
    });
  });

  it("keeps what the caller named over the request context", async () => {
    const create = vi.fn(async (args: { data: Record<string, unknown> }) => args.data);
    const db = { auditLog: { create } } as never;
    await inRequestContext({ ip: "203.0.113.7", userAgent: "request-ua" }, () =>
      audit(db, { businessId: "b1", action: "LOGIN", module: "auth", ip: "198.51.100.2", userAgent: "login-ua" })
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ ip: "198.51.100.2", userAgent: "login-ua" }),
    });
  });
});
