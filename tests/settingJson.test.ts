import { describe, expect, it } from "vitest";
import { parseSettingValue, settingsRecord } from "@/lib/settingJson";

describe("settings JSON", () => {
  it("keeps a plain payment note instead of throwing, and still reads real JSON", () => {
    const note = "KBZ Pay 09123456789";
    expect(parseSettingValue(note)).toBe(note);
    expect(parseSettingValue('{"enabled":true}')).toEqual({ enabled: true });

    const record = settingsRecord([
      { key: "modules", value: JSON.stringify({ miniMartEnabled: true, features: { pos: true } }) },
      { key: "payments", value: note },
    ]);
    expect(record.modules).toEqual({ miniMartEnabled: true, features: { pos: true } });
    expect(record.payments).toBe(note);
  });
});
