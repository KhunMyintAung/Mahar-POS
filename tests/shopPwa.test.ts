import { describe, expect, it } from "vitest";
import { shopLogoDataUrl, shopManifest, shopPwaPaths } from "@/lib/shopPwaManifest";

describe("shop PWA manifest", () => {
  it("installs as the shop: shop name, short_name, logo icons, shop start/scope", () => {
    const m = shopManifest("mahar-shwe-mobile", "Mahar Shwe Mobile");
    expect(m.name).toBe("Mahar Shwe Mobile");
    expect(m.short_name).toBe("Mahar Shwe Mobile");
    expect(m.id).toBe("/shop/mahar-shwe-mobile");
    expect(m.start_url).toBe("/shop/mahar-shwe-mobile");
    expect(m.scope).toBe("/shop/mahar-shwe-mobile");
    expect(m.display).toBe("standalone");
    expect(m.icons.map((i) => i.sizes)).toEqual(["192x192", "512x512", "512x512"]);
    expect(m.icons.every((i) => i.src.startsWith("/shop/mahar-shwe-mobile/icon/"))).toBe(true);
    expect(m.icons[2].purpose).toBe("maskable");
  });

  it("two shops are two apps", () => {
    expect(shopManifest("a-shop", "A").id).not.toBe(shopManifest("b-shop", "B").id);
    expect(shopPwaPaths("a-shop").manifest).toBe("/shop/a-shop/manifest.webmanifest");
  });

  it("only raster data-URL logos are embedded (never SVG)", () => {
    expect(shopLogoDataUrl("data:image/png;base64,iVBORw0KGgo=")).toContain("image/png");
    expect(shopLogoDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(shopLogoDataUrl("https://example.com/logo.png")).toBeNull();
    expect(shopLogoDataUrl(null)).toBeNull();
  });
});
