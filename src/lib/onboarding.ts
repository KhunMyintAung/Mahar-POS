/** Guided first-run setup: which steps are done is read from the shop's real data,
 *  so the checklist can never claim a step the shop has not actually taken. */

export const ONBOARDING_KEY = "onboarding";
export const SAMPLE_SKU_PREFIX = "SAMPLE-";
export const SAMPLE_MARKER = "နမူနာ ပစ္စည်း (onboarding sample)";

export type OnboardingStepKey =
  | "shop" | "item" | "stock" | "sale" | "staff" | "online" | "telegram";

export interface OnboardingFacts {
  shopName: string;
  phone: string | null;
  address: string | null;
  city: string | null;
  itemCount: number;
  sampleCount: number;
  stockQty: number;
  saleCount: number;
  userCount: number;
  staffCount: number;
  onlineEnabled: boolean;
  shopSlug: string | null;
  telegramLinked: boolean;
}

export interface OnboardingState {
  dismissedAt?: string;
  skipped?: OnboardingStepKey[];
  completedAt?: string;
  startedAt?: string;
}

export interface OnboardingStep {
  key: OnboardingStepKey;
  done: boolean;
  skipped: boolean;
  optional: boolean;
}

export const OPTIONAL_STEPS: OnboardingStepKey[] = ["staff", "online", "telegram"];

export function parseOnboardingState(raw: string | null | undefined): OnboardingState {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as OnboardingState;
    return {
      dismissedAt: typeof v.dismissedAt === "string" ? v.dismissedAt : undefined,
      completedAt: typeof v.completedAt === "string" ? v.completedAt : undefined,
      startedAt: typeof v.startedAt === "string" ? v.startedAt : undefined,
      skipped: Array.isArray(v.skipped)
        ? v.skipped.filter((k): k is OnboardingStepKey => OPTIONAL_STEPS.includes(k as OnboardingStepKey))
        : [],
    };
  } catch {
    return {};
  }
}

export function onboardingSteps(facts: OnboardingFacts, state: OnboardingState): OnboardingStep[] {
  const done: Record<OnboardingStepKey, boolean> = {
    shop: Boolean(facts.shopName.trim() && facts.phone?.trim() && (facts.address?.trim() || facts.city?.trim())),
    item: facts.itemCount > 0,
    stock: facts.stockQty > 0,
    sale: facts.saleCount > 0,
    staff: facts.userCount > 1 || facts.staffCount > 0,
    online: facts.onlineEnabled && Boolean(facts.shopSlug),
    telegram: facts.telegramLinked,
  };
  const skipped = new Set(state.skipped ?? []);
  return (Object.keys(done) as OnboardingStepKey[]).map((key) => ({
    key,
    done: done[key],
    skipped: !done[key] && skipped.has(key),
    optional: OPTIONAL_STEPS.includes(key),
  }));
}

/** Finished when every core step is done and each optional one is done or skipped. */
export function onboardingComplete(steps: OnboardingStep[]): boolean {
  return steps.every((s) => s.done || s.skipped);
}

export function onboardingProgress(steps: OnboardingStep[]): { done: number; total: number } {
  return { done: steps.filter((s) => s.done || s.skipped).length, total: steps.length };
}

/** Show the wizard to a new shop, or one that started it; never nag an old shop
 *  that is already trading, and never after "နောက်မှ" or completion. */
export function shouldShowOnboarding(args: {
  businessCreatedAt: Date;
  state: OnboardingState;
  steps: OnboardingStep[];
  now?: Date;
}): boolean {
  if (args.state.dismissedAt) return false;
  if (onboardingComplete(args.steps)) {
    // One celebrate card, only for a shop that was actually guided here.
    return Boolean(args.state.startedAt && !args.state.completedAt);
  }
  const ageDays = ((args.now ?? new Date()).getTime() - args.businessCreatedAt.getTime()) / 86_400_000;
  return ageDays <= 90 || Boolean(args.state.startedAt);
}

export const SAMPLE_ITEMS = [
  { sku: `${SAMPLE_SKU_PREFIX}1`, name: "နမူနာ — ဖုန်းကာဗာ", costPrice: 3000, sellingPrice: 5000, qty: 10 },
  { sku: `${SAMPLE_SKU_PREFIX}2`, name: "နမူနာ — အားသွင်းကြိုး", costPrice: 4000, sellingPrice: 7000, qty: 10 },
  { sku: `${SAMPLE_SKU_PREFIX}3`, name: "နမူနာ — မှန်ကာကွယ်", costPrice: 2000, sellingPrice: 4000, qty: 10 },
] as const;
