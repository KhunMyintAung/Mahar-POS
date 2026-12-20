import { z } from "zod";
import type { Tx } from "@/lib/prisma";

// Sales tax (အခွန်), one setting per business in SystemSetting under key "tax".
// EXCLUSIVE: prices are before tax, tax is added on top of the bill.
// INCLUSIVE: prices already contain the tax; it is only taken out for the receipt.
// All amounts are BigInt minor units, as everywhere else.

export const TAX_SETTINGS_KEY = "tax";

export type TaxMode = "EXCLUSIVE" | "INCLUSIVE";

export interface TaxSettings {
  enabled: boolean;
  /** Percent, e.g. 5 for 5%. May carry decimals (2.5). */
  rate: number;
  /** What the receipt calls it, e.g. "အခွန်" or "VAT". */
  name: string;
  mode: TaxMode;
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  enabled: false,
  rate: 5,
  name: "အခွန်",
  mode: "EXCLUSIVE",
};

export const taxSettingsSchema = z.object({
  enabled: z.boolean().default(DEFAULT_TAX_SETTINGS.enabled),
  rate: z.number().min(0).max(100).default(DEFAULT_TAX_SETTINGS.rate),
  name: z.string().trim().min(1).max(40).default(DEFAULT_TAX_SETTINGS.name),
  mode: z.enum(["EXCLUSIVE", "INCLUSIVE"]).default(DEFAULT_TAX_SETTINGS.mode),
});

/** Read stored settings leniently: a JSON string or an object, each field falling
 *  back to its default on its own, so one bad field never loses the rest. */
export function parseTaxSettings(value: unknown): TaxSettings {
  let raw: unknown = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_TAX_SETTINGS };
    }
  }
  if (!raw || typeof raw !== "object") return { ...DEFAULT_TAX_SETTINGS };
  const v = raw as Record<string, unknown>;
  const rate = typeof v.rate === "number" && Number.isFinite(v.rate)
    ? Math.min(100, Math.max(0, v.rate))
    : DEFAULT_TAX_SETTINGS.rate;
  const name = typeof v.name === "string" ? v.name.trim().slice(0, 40) : "";
  return {
    enabled: v.enabled === true,
    rate,
    name: name || DEFAULT_TAX_SETTINGS.name,
    mode: v.mode === "INCLUSIVE" ? "INCLUSIVE" : "EXCLUSIVE",
  };
}

/** numerator / denominator rounded half up, in integers. Denominator is positive. */
function divRound(numerator: bigint, denominator: bigint): bigint {
  const half = denominator / 2n;
  return numerator >= 0n
    ? (numerator + half) / denominator
    : -((-numerator + half) / denominator);
}

/** Tax on a taxable amount (subtotal less discount), in minor units.
 *  The rate goes to basis points first so no float ever touches the money:
 *  EXCLUSIVE tax = round(taxable * rate / 100), total = taxable + tax;
 *  INCLUSIVE tax = round(taxable * rate / (100 + rate)), total = taxable. */
export function computeTax(
  taxableMinor: bigint,
  settings: { rate: number; mode: TaxMode },
): { taxAmount: bigint; total: bigint } {
  const bps = BigInt(Math.min(10_000, Math.max(0, Math.round(settings.rate * 100))));
  if (bps === 0n || taxableMinor === 0n) return { taxAmount: 0n, total: taxableMinor };
  if (settings.mode === "INCLUSIVE") {
    return { taxAmount: divRound(taxableMinor * bps, 10_000n + bps), total: taxableMinor };
  }
  const taxAmount = divRound(taxableMinor * bps, 10_000n);
  return { taxAmount, total: taxableMinor + taxAmount };
}

/** The business's tax settings, read inside the caller's transaction so a sale
 *  and the settings it was taxed under are seen together. */
export async function loadTaxSettings(tx: Tx, businessId: string): Promise<TaxSettings> {
  const row = await tx.systemSetting.findUnique({
    where: { businessId_key: { businessId, key: TAX_SETTINGS_KEY } },
    select: { value: true },
  });
  return parseTaxSettings(row?.value);
}
