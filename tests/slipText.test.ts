import { describe, expect, it } from "vitest";
import { canvasFont, scriptRuns, textClusters } from "@/lib/slipText";

describe("slip text for the RawBT picture", () => {
  it("keeps the shop name's syllables whole, including the vowel the grapheme rules drop", () => {
    // မ + ဟာ (ဟ + ာ) + ရွှေ. ာ is the mark a plain grapheme split leaves behind.
    expect(textClusters("မဟာရွှေ").map((c) => c.text)).toEqual(["မ", "ဟာ", "ရွှေ"]);
    expect(textClusters("ကား").map((c) => c.text)).toEqual(["ကား"]);
    expect(textClusters("ဖုန်း").map((c) => c.text)).toEqual(["ဖု", "န်း"]);
  });

  it("draws the shop name as one Myanmar run, and leaves English and Thai as their own runs", () => {
    expect(scriptRuns("မဟာရွှေ")).toEqual([{ text: "မဟာရွှေ", script: "myanmar" }]);
    expect(scriptRuns("Mahar Shwe")).toEqual([{ text: "Mahar Shwe", script: "other" }]);
    expect(scriptRuns("สวัสดี")).toEqual([{ text: "สวัสดี", script: "thai" }]);
    expect(scriptRuns("Mahar မဟာရွှေ").map((r) => [r.script, r.text])).toEqual([
      ["other", "Mahar "],
      ["myanmar", "မဟာရွှေ"],
    ]);
    expect(scriptRuns("Hello สวัสดี").map((r) => r.script)).toEqual(["other", "thai"]);
  });

  it("does not draw Myanmar with Arial first", () => {
    const face = { fontStyle: "normal", fontWeight: "700", fontSize: "16px", fontFamily: "Arial, Pyidaungsu, \"Myanmar Text\", sans-serif" };
    const myanmar = canvasFont("myanmar", face, ["__Noto_Sans_Myanmar"]);
    expect(myanmar.startsWith("normal 700 16px")).toBe(true);
    expect(myanmar.indexOf("Noto Sans Myanmar")).toBeLessThan(myanmar.indexOf("Arial") === -1 ? myanmar.length : myanmar.indexOf("Arial"));
    expect(myanmar).not.toMatch(/^normal 700 16px Arial/);
    expect(canvasFont("other", face)).toContain("Arial");
    expect(canvasFont("thai", face)).toContain("Noto Sans Thai");
    expect(canvasFont("thai", face)).not.toMatch(/Arial/);
  });
});
