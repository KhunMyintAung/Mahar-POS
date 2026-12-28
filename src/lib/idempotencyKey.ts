import { z } from "zod";

/** The client's name for one transaction attempt (see idempotency.ts). */
export const clientRefSchema = z.string().trim().min(8).max(64).optional();

export function idempotencyKey(kind: string, businessId: string, clientRef: string): string {
  return `api:${kind}:${businessId}:${clientRef}`;
}

/** True for the error a racing second send of the same attempt gets. */
export function isDuplicateAttempt(error: unknown): boolean {
  return (error as { code?: string })?.code === "P2002";
}
