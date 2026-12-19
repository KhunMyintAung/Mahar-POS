import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_ABOUT, externalUrl, telegramUrl } from "../src/lib/about";
import { shopLinkHref } from "../src/lib/onlineShop";

const page = readFileSync(new URL("../src/app/(app)/about/page.tsx", import.meta.url), "utf8");

describe("about content", () => {
  it("points the website and customer live card at the Mahar POS landing page", () => {
    expect(DEFAULT_ABOUT.website).toBe("https://maharpos.shop");
    expect(DEFAULT_ABOUT.customerLiveUrl).toBe("https://maharpos.shop/#shops");
  });

  it("lists official community and support links, in that order", () => {
    expect(DEFAULT_ABOUT.viber).toBe("09 778 394 052");
    expect(DEFAULT_ABOUT.viberUrl).toBe(shopLinkHref("viber", "09 778 394 052"));
    expect(DEFAULT_ABOUT.community).toBe("https://t.me/+2gc9ml7iMgk1ZThl");
    expect(DEFAULT_ABOUT.telegram).toBe("@maharshwebot");
    expect(telegramUrl(DEFAULT_ABOUT.telegram)).toBe("https://t.me/maharshwebot");
    const labels = [...page.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(["Viber", "Community", "Telegram", "Website", "Manual"]);
    expect(page).toContain('value: "Mahar POS Community"');
    expect(page).toContain('value: "maharpos.shop"');
    expect(page).toContain('value: "User manual · အသုံးပြုနည်း"');
    expect(page).toContain('href: "/manual"');
    expect(page).toContain("about.viberUrl");
    expect(page).toContain("telegramUrl(about.telegram)");
  });

  it("keeps the donation account names and payloads", () => {
    expect(DEFAULT_ABOUT.kbzName).toBe("Khun Myint Aung (*******4052)");
    expect(DEFAULT_ABOUT.kbzPayload).toBe("hQZLQlpQYXlhQE8C8FACEFECMTFXFgl3g5QFLSYGEBAfnwgEAQGfJAEwF519efdc3ff89=");
    expect(DEFAULT_ABOUT.promptPayName).toBe("MR. KHUN MYINT AUNG");
    expect(DEFAULT_ABOUT.promptPayPayload).toBe("00020101021229370016A0000006770101110113006694407024653037645802TH6304DEAC");
    for (const field of ["kbzName", "kbzPayload", "promptPayName", "promptPayPayload"]) {
      expect(page).toContain(`about.${field}`);
    }
  });

  it("keeps Play-edition donation gating and the current community features", () => {
    expect(page).toMatch(/const donations = playEdition\s*\? \[\]/);
    expect(page).toContain("<TopDonations list={community.donations} />");
    expect(page).toContain("<UserFeedback list={community.feedback} />");
    expect(page).toContain("<CustomerLive />");
    expect(page).toContain("fmtDateTime(f.createdAt)");
    expect(page).toContain('api("/api/v1/community", { method: "POST", body: { rating, message } })');
  });

  it("does not show a developer photo or a personal profile", () => {
    const { kbzName, promptPayName, kbzPayload, promptPayPayload, ...published } = DEFAULT_ABOUT;
    void kbzName;
    void promptPayName;
    void kbzPayload;
    void promptPayPayload;
    const shown = `${JSON.stringify(published)}\n${page}`;
    for (const token of [
      "khun-myint-aung",
      "Mychoicemylife",
      "My Choice My Life",
      "Mylifemychoice68",
      "maharshwemobile",
      "Hsisheng",
      "Hsihseng",
      "Photo source",
      "developerPhoto",
      "facebook.com",
      "tiktok.com",
      "Developed by",
      "Khun Myint Aung",
    ]) {
      expect(shown).not.toContain(token);
    }
    expect(DEFAULT_ABOUT).not.toHaveProperty("facebook");
    expect(DEFAULT_ABOUT).not.toHaveProperty("tiktok");
    expect(DEFAULT_ABOUT).not.toHaveProperty("developer");
    expect(DEFAULT_ABOUT).not.toHaveProperty("developerPhoto");
    expect(DEFAULT_ABOUT).not.toHaveProperty("developerPhotoSource");
    expect(DEFAULT_ABOUT).not.toHaveProperty("location");
    expect(page).toContain("<MaharLogo ");
    expect(readFileSync("src/components/MaharLogo.tsx", "utf8")).toContain('"/mahar-pos-logo.png"');
    expect(page).not.toContain("mahar-pos-logo.svg");
  });

  it("builds safe external support links and preserves configured URLs", () => {
    expect(telegramUrl("@maharshwebot")).toBe("https://t.me/maharshwebot");
    expect(telegramUrl("https://t.me/example")).toBe("https://t.me/example");
    expect(telegramUrl("")).toBe("");
    expect(externalUrl("maharpos.shop")).toBe("https://maharpos.shop");
    expect(externalUrl("https://example.com/path")).toBe("https://example.com/path");
    expect(externalUrl("")).toBe("");
  });
});
