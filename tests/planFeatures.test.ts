import { describe, expect, it } from "vitest";
import { gateProFeatures, FEATURE_KEYS, type FeatureVisibility } from "@/lib/modules";

const allOn = Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])) as FeatureVisibility;

describe("gateProFeatures", () => {
  it("leaves everything on for a Pro shop", () => {
    expect(gateProFeatures(allOn, true)).toEqual(allOn);
  });

  it("turns off only Reports for a Free shop", () => {
    expect(gateProFeatures(allOn, false)).toEqual({ ...allOn, reports: false });
    expect(gateProFeatures({ ...allOn, repair: false }, false)).toEqual({ ...allOn, reports: false, repair: false });
  });

  it("does not turn a Pro feature back on if the shop had it off", () => {
    const g = gateProFeatures({ ...allOn, reports: false }, true);
    expect(g.reports).toBe(false);
  });
});
