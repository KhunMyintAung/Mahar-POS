export const MODULE_MODES = ["WALLET_ONLY", "MINI_MART_ONLY", "BOTH"] as const;
export type ModuleMode = (typeof MODULE_MODES)[number];

export const BUSINESS_CATEGORIES = [
  "PERSONAL",
  "MINI_MART",
  "MOBILE_SHOP",
  "ALL_IN_ONE",
] as const;
export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number];

export const FEATURE_KEYS = [
  "pos",
  "purchases",
  "items",
  "stock",
  "onlineShop",
  "repair",
  "biller",
  "wallets",
  "transfers",
  "withdraw",
  "credit",
  "incomeExpense",
  "reports",
  "customers",
  "suppliers",
  "users",
  "staff",
  "audit",
  "telegram",
  "about",
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type FeatureVisibility = Record<FeatureKey, boolean>;

export const FEATURE_DEFINITIONS: {
  key: FeatureKey;
  label: string;
  group: "Mini Mart" | "Mobile Shop" | "Mahar Mini POS" | "General";
}[] = [
  { key: "pos", label: "Sales & POS", group: "Mini Mart" },
  { key: "purchases", label: "Purchases", group: "Mini Mart" },
  { key: "items", label: "Items", group: "Mini Mart" },
  { key: "stock", label: "Stock", group: "Mini Mart" },
  { key: "onlineShop", label: "Online Shop", group: "Mini Mart" },
  { key: "repair", label: "Repair Jobs", group: "Mobile Shop" },
  { key: "biller", label: "Top-up Billers", group: "Mobile Shop" },
  { key: "suppliers", label: "Suppliers", group: "Mini Mart" },
  { key: "wallets", label: "Wallets", group: "Mahar Mini POS" },
  { key: "transfers", label: "Transfer", group: "Mahar Mini POS" },
  { key: "withdraw", label: "Withdraw", group: "Mahar Mini POS" },
  { key: "credit", label: "Credit & Payable", group: "Mahar Mini POS" },
  { key: "incomeExpense", label: "Other income & expense", group: "Mahar Mini POS" },
  { key: "reports", label: "Reports", group: "General" },
  { key: "customers", label: "Customers", group: "General" },
  { key: "users", label: "Users & Roles", group: "General" },
  { key: "staff", label: "Staff Management", group: "General" },
  { key: "audit", label: "Audit Logs", group: "General" },
  { key: "telegram", label: "Telegram", group: "General" },
  { key: "about", label: "About Us", group: "General" },
];

export const FEATURE_GROUPS = ["Mini Mart", "Mobile Shop", "Mahar Mini POS", "General"] as const;

export const BUSINESS_CATEGORY_LABELS: Record<BusinessCategory, string> = {
  PERSONAL: "Personal wallet & notes",
  MINI_MART: "Mini Mart / retail shop",
  MOBILE_SHOP: "Mobile phone shop & repair",
  ALL_IN_ONE: "All-in-one business",
};

/** What a new business is offered when picking a category.
 *
 *  PERSONAL and ALL_IN_ONE stay in BUSINESS_CATEGORIES so existing businesses already on
 *  one of them keep working (categoryPreset, the settings API schema, and stored data all
 *  still cover the full set) — they are just no longer offered to new sign-ups.
 */
export const SELECTABLE_BUSINESS_CATEGORIES = BUSINESS_CATEGORIES.filter(
  (category): category is Exclude<BusinessCategory, "PERSONAL" | "ALL_IN_ONE"> =>
    category !== "PERSONAL" && category !== "ALL_IN_ONE"
);

const MINI_MART_FEATURES: FeatureKey[] = ["pos", "purchases", "items", "stock", "onlineShop", "suppliers", "repair", "biller"];
const WALLET_FEATURES: FeatureKey[] = [
  "wallets",
  "transfers",
  "withdraw",
  "credit",
  "incomeExpense",
];

function visibility(enabled: readonly FeatureKey[]): FeatureVisibility {
  const enabledSet = new Set(enabled);
  return Object.fromEntries(
    FEATURE_KEYS.map((key) => [key, enabledSet.has(key)])
  ) as FeatureVisibility;
}

/** Off until the shop turns it on in Settings, whatever the shop's type: a public page is a
 *  step a shop takes on purpose. A stored menu without the key (every shop from before the
 *  Online Shop) falls back to this too, so none of them finds it switched on. */
const OPT_IN_FEATURES: FeatureKey[] = ["onlineShop", "staff"];

export function defaultFeaturesForMode(mode: ModuleMode): FeatureVisibility {
  const hidden = new Set<FeatureKey>(OPT_IN_FEATURES);
  if (mode === "WALLET_ONLY") MINI_MART_FEATURES.forEach((key) => hidden.add(key));
  if (mode === "MINI_MART_ONLY") WALLET_FEATURES.forEach((key) => hidden.add(key));
  return Object.fromEntries(
    FEATURE_KEYS.map((key) => [key, !hidden.has(key)])
  ) as FeatureVisibility;
}

export function categoryPreset(category: BusinessCategory): FeatureVisibility {
  switch (category) {
    case "PERSONAL":
      return visibility([
        "wallets", "transfers", "withdraw", "credit", "incomeExpense", "telegram", "about",
      ]);
    case "MINI_MART":
      return visibility([
        "pos", "purchases", "items", "stock", "wallets", "transfers", "withdraw",
        "credit", "incomeExpense", "reports", "customers", "suppliers", "telegram", "about",
      ]);
    case "MOBILE_SHOP":
      // A phone shop sells handsets and accessories and repairs them, so it wants the
      // whole retail side plus repair jobs.
      return visibility([
        "pos", "purchases", "items", "stock", "repair", "biller", "wallets", "transfers",
        "withdraw", "credit", "incomeExpense", "reports", "customers", "suppliers", "telegram",
        "about",
      ]);
    case "ALL_IN_ONE":
      return visibility(FEATURE_KEYS.filter((key) => !OPT_IN_FEATURES.includes(key)));
  }
}

export function modeForFeatures(features: FeatureVisibility): ModuleMode {
  const hasMiniMart = MINI_MART_FEATURES.some((key) => features[key]);
  const hasWallet = WALLET_FEATURES.some((key) => features[key]);
  if (hasMiniMart && hasWallet) return "BOTH";
  if (hasMiniMart) return "MINI_MART_ONLY";
  return "WALLET_ONLY";
}

export interface ModuleAccess {
  mode: ModuleMode;
  miniMartEnabled: boolean;
  walletsEnabled: boolean;
  category: BusinessCategory | "CUSTOM";
  features: FeatureVisibility;
}

export function supportsRepairs(category: string): boolean {
  return category !== "MINI_MART";
}

export function parseModuleAccess(value: unknown): ModuleAccess {
  const setting = value && typeof value === "object"
    ? value as { mode?: unknown; miniMartEnabled?: unknown; category?: unknown; features?: unknown }
    : {};
  const legacyMode = MODULE_MODES.includes(setting.mode as ModuleMode)
    ? setting.mode as ModuleMode
    : setting.miniMartEnabled === true
      ? "BOTH"
      : "WALLET_ONLY";
  const rawFeatures = setting.features && typeof setting.features === "object"
    ? setting.features as Record<string, unknown>
    : null;
  const defaults = defaultFeaturesForMode(legacyMode);
  const features = Object.fromEntries(
    FEATURE_KEYS.map((key) => [
      key,
      rawFeatures && typeof rawFeatures[key] === "boolean" ? rawFeatures[key] : defaults[key],
    ])
  ) as FeatureVisibility;
  const category = BUSINESS_CATEGORIES.includes(setting.category as BusinessCategory)
    ? setting.category as BusinessCategory
    : "CUSTOM";
  if (!supportsRepairs(category)) features.repair = false;
  const mode = rawFeatures ? modeForFeatures(features) : legacyMode;

  return {
    mode,
    miniMartEnabled: MINI_MART_FEATURES.some((key) => features[key]),
    walletsEnabled: WALLET_FEATURES.some((key) => features[key]),
    category,
    features,
  };
}

export function moduleSetting(
  mode: ModuleMode,
  features = defaultFeaturesForMode(mode),
  category: BusinessCategory | "CUSTOM" = "CUSTOM"
) {
  if (!supportsRepairs(category)) features = { ...features, repair: false };
  return {
    mode: modeForFeatures(features),
    miniMartEnabled: MINI_MART_FEATURES.some((key) => features[key]),
    category,
    features,
  };
}

export function moduleSettingForCategory(category: BusinessCategory) {
  const features = categoryPreset(category);
  return moduleSetting(modeForFeatures(features), features, category);
}

/** The menu switches as a stored setting. The shop's type (a phone shop, a mini mart) is
 *  what it is, not what its menu happens to show, so turning one item on or off keeps it;
 *  it used to become CUSTOM, and a phone shop lost its phone shop templates. */
export function moduleSettingFromFeatures(features: FeatureVisibility, category: BusinessCategory | "CUSTOM" = "CUSTOM") {
  return moduleSetting(modeForFeatures(features), features, category);
}

/** A shop that sells and repairs phones, so phone names, brands, IMEIs and warranties apply.
 *  A mini mart gets none of it, even with Top-up Billers or Repair switched on; a shop from
 *  before categories (CUSTOM) counts as one when it runs Repair. */
export function isPhoneShop(access: { category: string; features: FeatureVisibility }): boolean {
  if (access.category === "MOBILE_SHOP" || access.category === "ALL_IN_ONE") return true;
  return access.category === "CUSTOM" && access.features.repair;
}

/** Detailed Reports require Pro. Other features follow the shop's menu switches. */
export const PRO_FEATURES: FeatureKey[] = ["reports"];

/** Turns the Pro-only features off when the shop is not Pro, leaving its other features as the
 *  shop set them. */
export function gateProFeatures(features: FeatureVisibility, pro: boolean): FeatureVisibility {
  if (pro) return features;
  const gated = { ...features };
  for (const key of PRO_FEATURES) gated[key] = false;
  return gated;
}
