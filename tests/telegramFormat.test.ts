import { describe, expect, it } from "vitest";
import { escHtml, premiumText, stripTelegramHtml, tgLog, tgTable, TG_DIVIDER } from "@/lib/telegramFormat";

describe("premium Telegram formatting", () => {
  it("boxes each section under a bold title and divider, values bold", () => {
    const out = premiumText("အရောင်း SAL-1\n\nပစ္စည်းများ\n- LCD × 1\n\nစုစုပေါင်း: 10,000 MMK\nလုပ်သူ: Ko");
    expect(out).toContain("<b>အရောင်း SAL-1</b>");
    expect(out).toContain(TG_DIVIDER);
    expect(out).toContain("<b>ပစ္စည်းများ</b>\n<blockquote>- LCD × 1</blockquote>");
    expect(out).toContain("စုစုပေါင်း: <b>10,000 MMK</b>");
    expect(out).not.toMatch(/[\u{1F000}-\u{1FAFF}]/u);
  });

  it("escapes shop and customer text so it can never break the markup", () => {
    const out = premiumText("အရောင်း <b>x</b>\n\nဖောက်သည်: A & B <script>");
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(out).toContain("A &amp; B &lt;script&gt;");
    expect(escHtml("<a>&")).toBe("&lt;a&gt;&amp;");
  });

  it("leaves a one-line prompt plain and passes formatted text through", () => {
    expect(premiumText("ဂဏန်း ရိုက်ထည့်ပါ")).toBe("ဂဏန်း ရိုက်ထည့်ပါ");
    const already = tgLog("မှတ်တမ်း", [["အချိန်", "2026-12-20 10:00:00 Asia/Yangon"]]);
    expect(premiumText(already)).toBe(already);
  });

  it("aligns amounts in a monospace column", () => {
    const table = tgTable([["အရောင်း", "1,000 MMK"], ["စုစုပေါင်း", "10,000 MMK"]]);
    const lines = stripTelegramHtml(table).split("\n");
    expect(lines[0].endsWith(" 1,000 MMK")).toBe(true);
    const visual = (l: string) => [...l].filter((c) => !/[\u102b-\u103e\u1058-\u1059\u105e-\u1060\u1071-\u1074\u1082\u1085-\u1086\u108d\u109d]/.test(c)).length;
    expect(visual(lines[0])).toBe(visual(lines[1]));
  });

  it("writes a log like a log: time, actor, action, result", () => {
    const log = tgLog("မှတ်တမ်း · Customer Bot", [
      ["အချိန်", "2026-12-20 10:08:59 Asia/Yangon"],
      ["လုပ်သူ", "Ko @koaung (id 555)"],
      ["လုပ်ဆောင်ချက်", "ဖောက်သည်: /start"],
      ["ရလဒ်", "Bot: Mahar Shwe"],
    ]);
    expect(log).toContain("<b>မှတ်တမ်း · Customer Bot</b>");
    expect(log).toContain("<pre>");
    expect(stripTelegramHtml(log)).toContain("အချိန်");
    expect(stripTelegramHtml(log)).not.toContain("<");
  });
});
