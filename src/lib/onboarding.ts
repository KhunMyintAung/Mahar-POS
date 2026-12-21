/** Guided first-run setup, kept deliberately short: add an item, make a sale,
 *  and (phone shops only) take in a repair. Everything else can wait.
 *  Which steps are done is read from the shop's real data, so the checklist
 *  can never claim a step the shop has not actually taken. */

export const ONBOARDING_KEY = "onboarding";
export const SAMPLE_SKU_PREFIX = "SAMPLE-";
export const SAMPLE_MARKER = "နမူနာ ပစ္စည်း (onboarding sample)";

export type OnboardingStepKey = "item" | "sale" | "repair";

export interface OnboardingFacts {
  itemCount: number;
  sampleCount: number;
  saleCount: number;
  repairCount: number;
  phoneShop: boolean;
}

export interface OnboardingState {
  dismissedAt?: string;
  completedAt?: string;
  startedAt?: string;
}

export interface OnboardingStep {
  key: OnboardingStepKey;
  done: boolean;
}

export function parseOnboardingState(raw: string | null | undefined): OnboardingState {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as OnboardingState;
    return {
      dismissedAt: typeof v.dismissedAt === "string" ? v.dismissedAt : undefined,
      completedAt: typeof v.completedAt === "string" ? v.completedAt : undefined,
      startedAt: typeof v.startedAt === "string" ? v.startedAt : undefined,
    };
  } catch {
    return {};
  }
}

export function onboardingSteps(facts: OnboardingFacts): OnboardingStep[] {
  const steps: OnboardingStep[] = [
    { key: "item", done: facts.itemCount > 0 },
    { key: "sale", done: facts.saleCount > 0 },
  ];
  if (facts.phoneShop) steps.push({ key: "repair", done: facts.repairCount > 0 });
  return steps;
}

export function onboardingComplete(steps: OnboardingStep[]): boolean {
  return steps.every((s) => s.done);
}

export function onboardingProgress(steps: OnboardingStep[]): { done: number; total: number } {
  return { done: steps.filter((s) => s.done).length, total: steps.length };
}

/** Show the wizard to a new shop, or one that started it; never nag an old shop
 *  that is already trading, and never after Close or completion. */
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
