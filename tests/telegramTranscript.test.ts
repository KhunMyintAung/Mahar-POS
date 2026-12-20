import { afterEach, describe, expect, it, vi } from "vitest";
import { claimTelegramUpdate, logTimestamp, nonTextKind, sendMessage, sendPhoto, withBotToken, withTranscript } from "@/lib/telegram";
import { redactSecrets } from "@/lib/redact";
import { audit } from "@/lib/audit";

// The conversation log keeps what the bot said to the customer's chat while it answered,
// and nothing it sent anywhere else (the shop's own chat gets slips and questions).
describe("withTranscript", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the messages to the one chat, in order", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, result: {} })));
    const { result, lines } = await withTranscript("555", () =>
      withBotToken("t", async () => {
        await sendMessage("555", "first");
        await sendMessage("999", "to staff");
        await sendMessage("555", "second");
        return 7;
      }),
    );
    expect(result).toBe(7);
    expect(lines).toEqual(["first", "second"]);
  });

  it("does not log a reply Telegram refused, and keeps a photo's caption", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return calls === 1
        ? new Response(JSON.stringify({ ok: false, description: "chat not found" }))
        : new Response(JSON.stringify({ ok: true, result: {} }));
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { lines } = await withTranscript("555", () =>
      withBotToken("t", async () => {
        await sendMessage("555", "never arrived");
        await sendPhoto("555", "file1", { caption: "your QR" });
      }),
    );
    expect(lines).toEqual(["[photo] your QR"]);
  });
});

describe("duplicate updates", () => {
  it("claims an update_id once per bot, then again after the hour", () => {
    const t = 1_700_000_000_000;
    expect(claimTelegramUpdate("owner-a", 42, t)).toBe(true);
    expect(claimTelegramUpdate("owner-a", 42, t + 1000)).toBe(false);
    // Another shop's bot has its own update_ids.
    expect(claimTelegramUpdate("owner-b", 42, t + 1000)).toBe(true);
    expect(claimTelegramUpdate("owner-a", 43, t + 1000)).toBe(true);
    expect(claimTelegramUpdate("owner-a", 42, t + 61 * 60_000)).toBe(true);
    // A malformed update is never dropped as a duplicate.
    expect(claimTelegramUpdate("owner-a", Number.NaN, t)).toBe(true);
  });
});

describe("non-text messages", () => {
  const chat = { id: 555, type: "private" };
  it("names a voice note with its length; text is not non-text", () => {
    expect(nonTextKind({ message_id: 1, chat, voice: { file_id: "v", duration: 12 } })).toEqual({ kind: "voice", duration: 12 });
    expect(nonTextKind({ message_id: 1, chat, audio: { file_id: "a", duration: 65 } })).toEqual({ kind: "audio", duration: 65 });
    expect(nonTextKind({ message_id: 1, chat, sticker: { file_id: "s" } })).toEqual({ kind: "sticker" });
    expect(nonTextKind({ message_id: 1, chat, text: "hello" })).toBeNull();
    expect(nonTextKind(undefined)).toBeNull();
  });
});

describe("log timestamps", () => {
  it("are on the Yangon clock, named", () => {
    // 03:38:59 UTC is 10:08:59 in Asia/Yangon (UTC+6:30).
    expect(logTimestamp(new Date("2026-12-20T03:38:59Z"))).toBe("2026-12-20 10:08:59 Asia/Yangon");
  });
});

describe("redactSecrets", () => {
  it("hides keys, tokens and passwords, and leaves the rest of the line", () => {
    const line = [
      "key sk-1234567890abcdef", "gemini AIzaSyA1234567890abcdef",
      "bot 123456789:AAE1234567890abcdefghijklmnopqrstuv",
      "vpn ss://abc@1.2.3.4:5/?x=1", "password: hunter2", "api_key=zzz999",
      "Bearer abcdefgh12345678",
    ].join(" · ");
    const out = redactSecrets(line);
    for (const secret of ["sk-1234", "AIzaSyA", "AAE1234", "abc@1.2.3.4", "hunter2", "zzz999", "abcdefgh12345678"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("password: [redacted]");
  });

  it("leaves ordinary shop text alone", () => {
    const line = "MS0012 · 09 777 123 456 · 15,000 Ks · token ထည့်ပါ · secretary: Ko";
    expect(redactSecrets(line)).toBe(line);
  });
});

describe("audit rows", () => {
  it("never store a secret field or a secret-shaped value", async () => {
    let row: Record<string, unknown> = {};
    const db = { auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => { row = data; return data; } } };
    await audit(db as never, {
      businessId: "b1", action: "UPDATE", module: "settings",
      before: { name: "Ko", password: "hunter2", telegramBotToken: "123456789:AAE1234567890abcdefghijklmnopqrstuv", passwordSet: true },
      after: { note: "new key sk-1234567890abcdef", amount: 1500n },
      reason: "password: hunter2",
    });
    expect(row.before).not.toContain("hunter2");
    expect(row.before).not.toContain("AAE1234");
    expect(row.before).toContain('"passwordSet":true');
    expect(row.after).not.toContain("sk-1234");
    expect(row.after).toContain('"amount":"1500"');
    expect(row.reason).toBe("password: [redacted]");
  });
});
