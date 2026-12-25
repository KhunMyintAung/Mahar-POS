import { prisma, Tx } from "./prisma";
import { isSecretField, redactSecrets } from "./redact";
import { currentRequest } from "./requestContext";

function safeJson(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  // An audit row is read back by people: a caller that hands over a whole record must
  // not store its password, token or key in it, whatever shape the value takes.
  return JSON.stringify(v, (k, val) => {
    if (k && isSecretField(k) && val !== undefined && val !== null && typeof val !== "boolean") return "[redacted]";
    if (typeof val === "bigint") return val.toString();
    if (typeof val === "string") return redactSecrets(val);
    return val;
  });
}

export async function audit(
  db: Tx | typeof prisma,
  entry: {
    businessId: string;
    userId?: string;
    branchId?: string | null;
    action: string;
    module: string;
    resourceType?: string;
    resourceId?: string;
    before?: unknown;
    after?: unknown;
    reason?: string;
    ip?: string;
    userAgent?: string;
  }
) {
  // Where it came from: what the caller named, else the request being served,
  // so the activity log can show time, IP, device and browser for every action.
  const request = currentRequest();
  return db.auditLog.create({
    data: {
      businessId: entry.businessId,
      userId: entry.userId,
      branchId: entry.branchId ?? undefined,
      action: entry.action,
      module: entry.module,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      before: safeJson(entry.before),
      after: safeJson(entry.after),
      reason: entry.reason ? redactSecrets(entry.reason) : entry.reason,
      ip: entry.ip ?? request?.ip,
      userAgent: (entry.userAgent ?? request?.userAgent)?.slice(0, 300),
    },
  });
}
