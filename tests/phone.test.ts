import { describe, expect, it } from "vitest";
import { isValidPhone } from "@/lib/phone";

describe("isValidPhone", () => {
  it("accepts Myanmar and international numbers", () => {
    expect(isValidPhone("09791234567")).toBe(true);
    expect(isValidPhone("+95 979 123 4567")).toBe(true);
    expect(isValidPhone("+66-81-234-5678")).toBe(true);
    expect(isValidPhone("01 234 567")).toBe(true);
  });

  it("accepts empty where the phone is optional", () => {
    expect(isValidPhone("")).toBe(true);
    expect(isValidPhone(undefined)).toBe(true);
    expect(isValidPhone(null)).toBe(true);
  });

  it("rejects letters and implausible lengths", () => {
    expect(isValidPhone("abc")).toBe(false);
    expect(isValidPhone("09abc123456")).toBe(false);
    expect(isValidPhone("12345")).toBe(false);
    expect(isValidPhone("+95 979 123 4567 8901")).toBe(false);
  });
});
