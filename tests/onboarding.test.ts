import { describe, expect, it } from "vitest";
import {
  onboardingComplete, onboardingProgress, onboardingSteps,
  parseOnboardingState, shouldShowOnboarding, type OnboardingFacts,
} from "@/lib/onboarding";

const empty: OnboardingFacts = {
  itemCount: 0, sampleCount: 0, saleCount: 0, repairCount: 0, phoneShop: false,
};
const full: OnboardingFacts = { ...empty, itemCount: 5, saleCount: 2, repairCount: 1 };

describe("onboarding", () => {
  it("is only item + sale, plus repair for phone shops", () => {
    expect(onboardingSteps(empty).map((s) => s.key)).toEqual(["item", "sale"]);
    expect(onboardingSteps({ ...empty, phoneShop: true }).map((s) => s.key))
      .toEqual(["item", "sale", "repair"]);
    expect(onboardingProgress(onboardingSteps(full))).toEqual({ done: 2, total: 2 });
    expect(onboardingProgress(onboardingSteps({ ...full, phoneShop: true })))
      .toEqual({ done: 3, total: 3 });
    expect(onboardingComplete(onboardingSteps({ ...full, repairCount: 0 }))).toBe(true);
    expect(onboardingComplete(onboardingSteps({ ...full, repairCount: 0, phoneShop: true })))
      .toBe(false);
  });

  it("shows to new shops, hides after close, never nags old trading shops", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    const steps = onboardingSteps(empty);
    expect(shouldShowOnboarding({ businessCreatedAt: now, state: {}, steps, now })).toBe(true);
    expect(shouldShowOnboarding({
      businessCreatedAt: now, state: { dismissedAt: "x" }, steps, now,
    })).toBe(false);
    expect(shouldShowOnboarding({
      businessCreatedAt: new Date("2025-01-01T00:00:00Z"), state: {}, steps, now,
    })).toBe(false);
    // Old stored state with skipped steps still parses.
    expect(parseOnboardingState(JSON.stringify({ skipped: ["staff"] }))).toEqual({});
  });

  it("celebrates once only for a guided shop", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    const steps = onboardingSteps(full);
    expect(shouldShowOnboarding({ businessCreatedAt: now, state: {}, steps, now })).toBe(false);
    expect(shouldShowOnboarding({
      businessCreatedAt: now, state: { startedAt: "x" }, steps, now,
    })).toBe(true);
    expect(shouldShowOnboarding({
      businessCreatedAt: now, state: { startedAt: "x", completedAt: "y" }, steps, now,
    })).toBe(false);
  });
});
