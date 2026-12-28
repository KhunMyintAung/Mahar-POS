import { describe, expect, it } from "vitest";
import { itemLabelsHtml } from "@/lib/itemMaster";
import { isPaintableImage } from "@/lib/slipSnapshot";

describe("label raster painting", () => {
  it("paints a barcode img from another frame (no instanceof)", () => {
    // An iframe <img> is not an instance of this window's HTMLImageElement;
    // that check dropped the bars from the RawBT raster entirely.
    const frameImg = { tagName: "IMG", naturalWidth: 154 } as unknown as Element;
    expect(isPaintableImage(frameImg)).toBe(true);
    expect(isPaintableImage({ tagName: "IMG", naturalWidth: 0 } as unknown as Element)).toBe(false);
    expect(isPaintableImage({ tagName: "DIV", naturalWidth: 9 } as unknown as Element)).toBe(false);
  });

  it("fills a 50x20 label: bigger name, price and taller, wider bars", () => {
    const html = itemLabelsHtml(
      [{ id: "p1", name: "Tecno Go 3 4GB 128", imei: "355190872712801", sellingPrice: 64000000 }],
      { sizeId: "50x20", copies: 1, autoPrint: false, currency: "MMK", gapMm: 2 },
    );
    expect(html).toContain("font-size:12.5px");
    expect(html).toContain("640,000 KS");
    expect(html).toContain("height:6.5mm");
    expect(html).toContain('class="bars"');
    // Bars use nearly the whole 50mm width (48mm), not a narrow strip.
    const width = /class="bars"[^>]*width:([\d.]+)mm/.exec(html);
    expect(Number(width?.[1])).toBeGreaterThan(44);
  });
});
