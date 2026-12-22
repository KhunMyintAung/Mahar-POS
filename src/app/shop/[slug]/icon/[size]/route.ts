import { readFile } from "node:fs/promises";
import path from "node:path";
import { createElement } from "react";
import { ImageResponse } from "next/og";
import { NextRequest, NextResponse } from "next/server";
import { loadShopPwa, SHOP_ICON_SIZES, shopLogoDataUrl } from "@/lib/shopPwa";

export const dynamic = "force-dynamic";

/** The shop's logo as a square PWA icon (192 or 512 PNG), padded on white so a
 *  wide or transparent logo still reads at home-screen size. A shop with no logo
 *  gets the Mahar mark. ?purpose=maskable pads further into the safe zone. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string; size: string }> }) {
  const { slug, size: sizeRaw } = await params;
  const size = Number(sizeRaw);
  if (!SHOP_ICON_SIZES.includes(size as (typeof SHOP_ICON_SIZES)[number])) {
    return new NextResponse(null, { status: 404 });
  }
  const shop = await loadShopPwa(slug);
  if (!shop) return new NextResponse(null, { status: 404 });

  let src = shopLogoDataUrl(shop.business.logoUrl);
  if (!src) {
    try {
      const fallback = await readFile(path.join(process.cwd(), "public", "mahar-icon-512.png"));
      src = `data:image/png;base64,${fallback.toString("base64")}`;
    } catch {
      src = null;
    }
  }
  const maskable = req.nextUrl.searchParams.get("purpose") === "maskable";
  const inner = Math.round(size * (maskable ? 0.72 : 0.92));
  const initial = (shop.business.name.trim()[0] ?? "S").toUpperCase();

  return new ImageResponse(
    createElement(
      "div",
      {
        style: {
          width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center",
          backgroundColor: "#ffffff",
        },
      },
      src
        ? createElement("img", { src, width: inner, height: inner, style: { objectFit: "contain" } })
        : createElement(
            "div",
            {
              style: {
                width: inner, height: inner, display: "flex", alignItems: "center", justifyContent: "center",
                backgroundColor: "#0c7a3b", color: "#ffffff", fontSize: Math.round(inner * 0.55), fontWeight: 700,
                borderRadius: Math.round(size * 0.2),
              },
            },
            initial,
          ),
    ),
    {
      width: size,
      height: size,
      headers: { "Cache-Control": "public, max-age=3600" },
    },
  );
}
