import { describe, expect, it } from "vitest";
import { planOf, isPro, proDaysLeft, trialUntil, TRIAL_DAYS, extendProUntil, isValidProExtension, isPaidPlan } from "@/lib/plan";

const now = new Date("2026-11-18T00:00:00Z");
const future = new Date("2026-12-01T00:00:00Z");
const past = new Date("2026-11-01T00:00:00Z");

describe("freemium plan", () => {
  it("is Pro while proUntil is in the future, Free otherwise", () => {
    expect(planOf(future, now)).toBe("PRO");
    expect(planOf(past, now)).toBe("FREE");
    expect(planOf(null, now)).toBe("FREE");
    expect(planOf(undefined, now)).toBe("FREE");
    expect(isPro(future, now)).toBe(true);
    expect(isPro(past, now)).toBe(false);
  });

  it("accepts an ISO string as well as a Date", () => {
    expect(planOf("2026-12-01T00:00:00Z", now)).toBe("PRO");
    expect(planOf("2026-11-01T00:00:00Z", now)).toBe("FREE");
  });

  it("badges only a bought plan: approved payment or operator paid mark, never trial, free extension or Free", () => {
    expect(isPaidPlan("PRO", true)).toBe(true); // approved payment, or paidBadge mark (direct KPay purchase)
    expect(isPaidPlan("PRO", false)).toBe(false); // free trial, or free/granted extension with no paid mark
    expect(isPaidPlan("FREE", true)).toBe(false); // expired
    expect(isPaidPlan("FREE", false)).toBe(false);
  });

  it("counts whole Pro days left, 0 once expired", () => {
    expect(proDaysLeft(future, now)).toBe(13);
    expect(proDaysLeft(past, now)).toBe(0);
    expect(proDaysLeft(null, now)).toBe(0);
  });

  it("gives a new shop a 60-day trial", () => {
    const until = trialUntil(now);
    expect(proDaysLeft(until, now)).toBe(TRIAL_DAYS);
    expect(planOf(until, now)).toBe("PRO");
  });

  describe("extendProUntil", () => {
    it("adds months onto the current end when Pro is still active (paying early keeps the days)", () => {
      // future is 2026-12-01; +1 month → 2027-01-01, not a month from today.
      expect(extendProUntil(future, 1, now).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    });

    it("adds exact months plus days", () => {
      expect(extendProUntil(future, 1, now, 15).toISOString()).toBe("2027-01-16T00:00:00.000Z");
      expect(extendProUntil(null, 0, now, 7).toISOString()).toBe("2026-11-25T00:00:00.000Z");
      expect(isValidProExtension(1, 15)).toBe(true);
      expect(isValidProExtension(0, 0)).toBe(true);
      expect(isValidProExtension(-1, 0)).toBe(false);
      expect(isValidProExtension(0, 367)).toBe(false);
      expect(isValidProExtension(1.5, 0)).toBe(false);
    });

    it("adds from today when Free or expired", () => {
      expect(extendProUntil(past, 1, now).toISOString()).toBe("2026-12-18T00:00:00.000Z");
      expect(extendProUntil(null, 12, now).toISOString()).toBe("2027-11-18T00:00:00.000Z");
    });
  });
});
