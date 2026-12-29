import { describe, expect, it } from "vitest";
import { imageThumbUrl, itemImageRef, normalizeExternalImageUrl } from "@/lib/itemImageUrl";

const ID = "1AbC_dEfGhIjKlMnOpQrStUvWxYz0123";

describe("normalizeExternalImageUrl", () => {
  it("turns Drive share links into the thumbnail endpoint", () => {
    const want = `https://drive.google.com/thumbnail?id=${ID}&sz=w1200`;
    expect(normalizeExternalImageUrl(`https://drive.google.com/file/d/${ID}/view?usp=sharing`)).toBe(want);
    expect(normalizeExternalImageUrl(`https://drive.google.com/open?id=${ID}`)).toBe(want);
    expect(normalizeExternalImageUrl(`https://drive.google.com/uc?export=view&id=${ID}`)).toBe(want);
    expect(normalizeExternalImageUrl(`https://lh3.googleusercontent.com/d/${ID}=w800`)).toBe(want);
  });
  it("accepts a Sheet =IMAGE formula paste and plain https images", () => {
    expect(normalizeExternalImageUrl(`=IMAGE("https://drive.google.com/file/d/${ID}/view")`))
      .toBe(`https://drive.google.com/thumbnail?id=${ID}&sz=w1200`);
    expect(normalizeExternalImageUrl("https://example.com/phone.jpg")).toBe("https://example.com/phone.jpg");
  });
  it("refuses spreadsheet links, http, private hosts and credentials", () => {
    expect(normalizeExternalImageUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit`)).toBeNull();
    expect(normalizeExternalImageUrl("http://example.com/phone.jpg")).toBeNull();
    expect(normalizeExternalImageUrl("https://192.168.1.5/phone.jpg")).toBeNull();
    expect(normalizeExternalImageUrl("https://localhost/phone.jpg")).toBeNull();
    expect(normalizeExternalImageUrl("https://user:pass@example.com/phone.jpg")).toBeNull();
    expect(normalizeExternalImageUrl("not a link")).toBeNull();
  });
});

describe("imageThumbUrl / itemImageRef", () => {
  it("shrinks Drive thumbnails for cards, leaves stored photos alone", () => {
    expect(imageThumbUrl(`https://drive.google.com/thumbnail?id=${ID}&sz=w1200`, 400))
      .toBe(`https://drive.google.com/thumbnail?id=${ID}&sz=w400`);
    expect(imageThumbUrl("/api/public/item-image/abc", 400)).toBe("/api/public/item-image/abc");
    expect(itemImageRef({ id: "a", url: "https://example.com/x.jpg" }))
      .toEqual({ id: "a", url: "https://example.com/x.jpg", external: true });
    expect(itemImageRef({ id: "a", url: null }))
      .toEqual({ id: "a", url: "/api/public/item-image/a", external: false });
  });
});
