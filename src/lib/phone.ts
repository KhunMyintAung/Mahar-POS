/** A phone number a shop can actually ring: an optional leading +, then digits with
 *  spaces or dashes between them, 7–15 digits in all (Myanmar mobiles and
 *  international numbers both fit). Empty is fine where the phone is optional. */
export function isValidPhone(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  const trimmed = value.trim();
  if (trimmed === "") return true;
  if (!/^\+?[0-9][0-9\s-]*$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export const PHONE_ERROR = "Enter a valid phone number";
