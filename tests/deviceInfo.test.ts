import { describe, expect, it } from "vitest";
import { deviceInfo, deviceLabel } from "@/lib/deviceInfo";
import { requestIp, requestUserAgent } from "@/lib/requestContext";

describe("deviceInfo", () => {
  it("reads an Android phone model, OS and Chrome version", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14; Redmi Note 8 Pro Build/UP1A.231005.007; wv) " +
      "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.200 Mobile Safari/537.36";
    expect(deviceInfo(ua)).toEqual({
      device: "Redmi Note 8 Pro",
      os: "Android 14",
      browser: "Chrome 131 (in-app)",
    });
    expect(deviceLabel(ua)).toBe("Redmi Note 8 Pro · Android 14 · Chrome 131 (in-app)");
  });

  it("does not mistake Edge or Samsung Internet for Chrome", () => {
    expect(
      deviceInfo(
        "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.2210.126"
      )
    ).toMatchObject({ device: "Samsung Galaxy S23 Ultra (SM-S918B)", browser: "Edge 120" });
    expect(
      deviceInfo(
        "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36"
      )?.browser
    ).toBe("Samsung Internet 25");
  });

  it("reads iPhone Safari and a Windows PC", () => {
    expect(
      deviceInfo(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1"
      )
    ).toEqual({ device: "iPhone", os: "iOS 17.4", browser: "Safari 17" });
    expect(
      deviceInfo(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
      )
    ).toEqual({ device: "Windows PC", os: "Windows 10/11", browser: "Chrome 131" });
  });

  it("reads the exact model from Client Hints when Chrome hides it in the UA", () => {
    const headers = new Headers({
      "user-agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
      "sec-ch-ua-model": '"Redmi Note 8 Pro"',
      "sec-ch-ua-platform": '"Android"',
      "sec-ch-ua-platform-version": '"14.0.0"',
      "sec-ch-ua-full-version-list": '"Google Chrome";v="131.0.6778.200", "Chromium";v="131.0.6778.200", "Not(A:Brand";v="99.0.0.0"',
    });
    expect(deviceInfo(requestUserAgent(headers))).toEqual({
      device: "Redmi Note 8 Pro", os: "Android 14", browser: "Chrome 131",
    });
  });

  it("names Samsung model codes and in-app browsers", () => {
    expect(deviceInfo(
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36"
    )?.device).toBe("Samsung Galaxy S23 Ultra (SM-S918B)");
    expect(deviceInfo(
      "Mozilla/5.0 (Linux; Android 13; Redmi 12C Build/TP1A; wv) AppleWebKit/537.36 Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 [FBAN/FB4A;FBAV/440.0.0.0;]"
    )?.browser).toBe("Facebook app");
  });

  it("is empty when nothing was recorded", () => {
    expect(deviceInfo(null)).toBeNull();
    expect(deviceInfo("")).toBeNull();
    expect(deviceLabel(undefined)).toBe("");
  });
});

describe("requestIp", () => {
  it("takes the first forwarded address", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" });
    expect(requestIp(headers)).toBe("203.0.113.7");
  });
  it("falls back to x-real-ip", () => {
    expect(requestIp(new Headers({ "x-real-ip": "203.0.113.9" }))).toBe("203.0.113.9");
    expect(requestIp(new Headers())).toBeUndefined();
  });
});
