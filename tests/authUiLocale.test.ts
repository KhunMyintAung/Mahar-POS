import { describe, expect, it } from "vitest";
import { googleButtonLocale, signInSeparator } from "@/lib/authUiLocale";

describe("Google sign-in UI follows the app language", () => {
  it.each([
    ["mm", "my", "သို့မဟုတ်"],
    ["en", "en", "or"],
    ["th", "th", "หรือ"],
  ] as const)("maps %s to its SDK locale and separator", (language, locale, separator) => {
    expect(googleButtonLocale(language)).toBe(locale);
    expect(signInSeparator(language)).toBe(separator);
  });
});
