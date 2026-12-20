import { describe, expect, it } from "vitest";
import { pageCss, printableMm, ROLL_MM, SLIP_LAYOUT_MM, slipZoom } from "@/lib/printSettings";

describe("receipt paper", () => {
  it("lays the slip out at 70mm inside the 72mm printable area, centred on the 80mm roll", () => {
    expect(ROLL_MM).toBe(80);
    expect(printableMm()).toBe(72);
    expect(SLIP_LAYOUT_MM).toBe(70);
    expect(slipZoom()).toBe(1);
    expect(pageCss()).toBe("@page{size:80mm auto;margin:0}");
    expect(pageCss()).not.toContain("58mm");
  });
});
