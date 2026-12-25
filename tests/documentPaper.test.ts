import { describe, expect, it } from "vitest";
import { a5InvoiceCss, a5PrintCss, parseDocumentPaper, usesA5Sheet } from "@/lib/documentPaper";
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
    expect(css).toContain(".a5-sheet{width:132mm");
    expect(css).toContain("page-break-inside:avoid");
    // Preview and print share the form styles, sized off the sheet width.
    expect(css).toContain(a5InvoiceCss());
    expect(a5InvoiceCss()).toContain("container-type:inline-size");
    expect(a5InvoiceCss()).toContain(".a5-items th,.a5-items td{border:");
    expect(css).not.toContain("80mm");
    expect(css).not.toContain("58mm");
    expect(pageCss()).toBe("@page{size:80mm auto;margin:0}");
    expect(pageCss()).not.toContain("58");
  });
});
