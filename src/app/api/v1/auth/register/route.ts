import { isTimeZone } from "@/lib/format";
import { NextRequest, NextResponse } from "next/server";
import { CURRENCIES } from "@/lib/currency";
import { z } from "zod";
import { createSession, SESSION_COOKIE } from "@/lib/auth";
import { errorJson, handleError, parseBody } from "@/lib/api";
import { registerTenant } from "@/lib/tenant";
import { notifyNewSignup, sendWelcomeEmail } from "@/lib/mail";
import { captureServerEvent } from "@/lib/posthogServer";
import { logServer } from "@/lib/posthogLogs";

const schema = z.object({
  businessName: z.string().trim().min(2).max(80),
  ownerName: z.string().trim().min(2).max(80).optional(),
  // No "@": a username shaped like an email could pass for someone's address.
  username: z.string().trim().toLowerCase().min(3).max(40)
    .regex(/^[a-z0-9_.-]+$/, "Username: letters, numbers, dots, dashes and underscores only"),
  email: z.string().trim().toLowerCase().email().max(160),
  phone: z.string().trim().max(30).optional(),
  // The sign-up form asks for it; older app versions that do not send one still register.
  city: z.string().trim().max(80).optional(),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
  currency: z.enum(CURRENCIES).default("MMK"),
  // The zone of the device the shop signed up on. One the server does not know is not kept.
  timezone: z.string().trim().min(1).max(80).default("Asia/Yangon").transform((zone) => (isTimeZone(zone) ? zone : "Asia/Yangon")),
  businessCategory: z.enum(["PERSONAL", "MINI_MART", "MOBILE_SHOP", "ALL_IN_ONE"]).optional(),
  moduleMode: z.enum(["WALLET_ONLY", "MINI_MART_ONLY", "BOTH"]).optional(),
});

const attempts = new Map<string, { count: number; resetAt: number }>();

function allowRegistration(ip: string) {
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || current.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 60 * 60_000 });
    return true;
  }
  if (current.count >= 10) return false;
  current.count += 1;
  return true;
}

export async function POST(req: NextRequest) {
  try {
    const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
    if (!allowRegistration(ip)) {
      return errorJson(429, "Too many registration attempts. Try again later.");
    }

    const input = await parseBody(req, schema);
    const { business, owner } = await registerTenant(input);
    // Neither waits: a slow or missing mail service never holds up the new shop.
    sendWelcomeEmail({ to: input.email, name: owner.name, businessName: business.name, username: owner.username, currency: input.currency });
    notifyNewSignup({ businessName: business.name, email: input.email, username: owner.username, method: "Register form" });
    const userAgent = req.headers.get("user-agent") ?? undefined;
    const { token, expiresAt } = await createSession(owner.id, { ip, userAgent });

    captureServerEvent(req, owner.id, "user_registered", {
      method: "register_form",
      currency: input.currency,
      business_category: input.businessCategory,
      module_mode: input.moduleMode,
      business_id: business.id,
    });
    logServer("info", "New shop registered", { posthogDistinctId: owner.id, business_id: business.id });

    const res = NextResponse.json({
      ok: true,
      data: { name: owner.name, username: owner.username },
    }, { status: 201 });
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      expires: expiresAt,
      path: "/",
    });
    return res;
  } catch (error) {
    return handleError(error);
  }
}
