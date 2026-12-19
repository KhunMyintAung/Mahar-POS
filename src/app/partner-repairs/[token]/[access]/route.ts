import { NextResponse, type NextRequest } from "next/server";
import { partnerShopSlug } from "@/lib/partnerPortal";
import { partnerAccessCookie, readPortal, tokenPortalId, type PortalRecord } from "@/services/partnerPortalService";

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; access: string }> }) {
  const { token: shop, access } = await params;
  const id = tokenPortalId(access);
  const row = id ? await readPortal(id) : null;
  if (!row || partnerShopSlug((JSON.parse(row.value) as PortalRecord).partner) !== shop) {
    return new NextResponse("Partner link not found", { status: 404 });
  }
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: `/partner-repairs/${encodeURIComponent(shop)}/`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
  response.cookies.set(partnerAccessCookie(shop), access, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax",
    path: "/api/public/partner-repairs/", maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
