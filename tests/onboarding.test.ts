import { describe, expect, it } from "vitest";
import {
  onboardingComplete, onboardingProgress, onboardingSteps,
  parseOnboardingState, shouldShowOnboarding, type OnboardingFacts,
} from "@/lib/onboarding";

const empty: OnboardingFacts = {
  shopName: "Test", phone: null, address: null, city: null,
  itemCount: 0, sampleCount: 0, stockQty: 0, saleCount: 0,
  userCount: 1, staffCount: 0, onlineEnabled: false, shopSlug: null, telegramLinked: false,
};
const full: OnboardingFacts = {
  ...empty, phone: "09", city: "Yangon", itemCount: 5, stockQty: 20,
  saleCount: 2, userCount: 2, onlineEnabled: true, shopSlug: "test", telegramLinked: true,
};

describe("onboarding", () => {
  it("detects steps from real data", () => {
    expect(onboardingSteps(empty, {}).every((s) => !s.done)).toBe(true);
    expect(onboardingComplete(onboardingSteps(full, {}))).toBe(true);
    expect(onboardingProgress(onboardingSteps(full, {}))).toEqual({ done: 7, total: 7 });
  });

  it("optional steps can be skipped, core cannot", () => {
    const core: OnboardingFacts = { ...full, userCount: 1, onlineEnabled: false, telegramLinked: false };
    const steps = onboardingSteps(core, { skipped: ["staff", "online", "telegram"] });
    expect(onboardingComplete(steps)).toBe(true);
    const parsed = parseOnboardingState(JSON.stringify({ skipped: ["sale", "staff"] }));
    expect(parsed.skipped).toEqual(["staff"]);
  });

  it("shows to new shops, hides after dismiss, never nags old trading shops", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    const steps = onboardingSteps(empty, {});
    expect(shouldShowOnboarding({ businessCreatedAt: now, state: {}, steps, now })).toBe(true);
    expect(shouldShowOnboarding({
      businessCreatedAt: now, state: { dismissedAt: "x" }, steps, now,
    })).toBe(false);
    expect(shouldShowOnboarding({
      businessCreatedAt: new Date("2025-01-01T00:00:00Z"), state: {}, steps, now,
    })).toBe(false);
  });

  it("celebrates once only for a guided shop", () => {
    const now = new Date("2026-12-21T00:00:00Z");
    const steps = onboardingSteps(full, {});
    expect(shouldShowOnboarding({ businessCreatedAt: now, state: {}, steps, now })).toBe(false);
    expect(shouldShowOnboarding({
      businessCreatedAt: now, state: { startedAt: "x" }, steps, now,
    })).toBe(true);
    expect(shouldShowOnboarding({
      businessCreatedAt: now, state: { startedAt: "x", completedAt: "y" }, steps, now,
    })).toBe(false);
  });
});
