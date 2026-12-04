import { describe, expect, it } from "vitest";
import { pageCss, printableMm, ROLL_MM, slipZoom } from "@/lib/printSettings";

describe("receipt paper", () => {
  it("lays the roll out at 80mm with no zoom and no 58mm page", () => {
    expect(ROLL_MM).toBe(80);
    expect(printableMm()).toBe(80);
    expect(slipZoom()).toBe(1);
    expect(pageCss()).toBe("@page{size:80mm auto;margin:0}");
    expect(pageCss()).not.toContain("58mm");
  });
});
