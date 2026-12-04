import { describe, expect, it } from "vitest";
import { a5PrintCss, parseDocumentPaper, usesA5Sheet } from "@/lib/documentPaper";
import { pageCss } from "@/lib/printSettings";

describe("invoice paper", () => {
  it("keeps the roll unless A5 was chosen", () => {
    expect(parseDocumentPaper(null)).toBe("roll");
    expect(parseDocumentPaper("80")).toBe("roll");
    expect(parseDocumentPaper("a5")).toBe("a5");
    expect(usesA5Sheet("roll")).toBe(false);
    expect(usesA5Sheet("a5")).toBe(true);
  });

  it("fits an invoice to A5 without using the thermal page", () => {
    const css = a5PrintCss();
    expect(css).toContain("@page{size:148mm 210mm;margin:8mm}");
    expect(css).toContain("@media print");
    expect(css).toContain("font-size:11px");
    expect(css).toContain("page-break-inside:avoid");
    expect(css).not.toContain("80mm");
    expect(css).not.toContain("58mm");
    expect(pageCss(58)).toBe("@page{margin:0}");
    expect(pageCss(80)).toBe("@page{size:80mm auto;margin:3mm}");
  });
});
