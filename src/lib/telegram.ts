// Minimal Telegram Bot API client. No SDK dependency — just fetch against
// https://api.telegram.org.
//
// Each Mahar Mini POS user brings their own bot (their own token), so there is
// no single global token. In-conversation calls (sendMessage etc.) pull the
// active token from an AsyncLocalStorage context set once per webhook
// request by withBotToken() — this avoids threading a token argument through
// every function in telegramBot.ts. Admin calls (setWebhook, getMe) that run
// outside that context — e.g. when a user first saves their token — take the
// token as an explicit argument instead.

import { AsyncLocalStorage } from "node:async_hooks";
import { shopZone } from "./dates";
import { redactSecrets } from "./redact";
import { premiumText, stripTelegramHtml } from "./telegramFormat";

const tokenContext = new AsyncLocalStorage<string>();

/** What the bot says to one chat while `fn` runs, in order — for the conversation log the
 *  shop's reports bot gets. Sends to other chats are not kept. */
const transcriptContext = new AsyncLocalStorage<{ chatId: string; lines: string[] }>();
export async function withTranscript<T>(chatId: string, fn: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const store = { chatId, lines: [] as string[] };
  const result = await transcriptContext.run(store, fn);
  return { result, lines: store.lines };
}
function keep(chatId: string, text: string) {
  const store = transcriptContext.getStore();
  if (store && store.chatId === chatId && text) store.lines.push(text);
}

/** Telegram sends an update again when it does not hear back in time, and the same
 *  update_id can arrive twice. The first delivery claims it; a repeat inside the hour
 *  is dropped, so an order, an AI answer or a log line is never made twice from one
 *  message. In memory, like the AI rate limit: one server runs the bot. A malformed
 *  update (no usable id) is never dropped on this account. */
const seenUpdates = new Map<string, number>();
const UPDATE_TTL_MS = 60 * 60_000;
export function claimTelegramUpdate(ownerUserId: string, updateId: number, now = Date.now()): boolean {
  if (!Number.isFinite(updateId)) return true;
  const key = `${ownerUserId}:${updateId}`;
  const seenAt = seenUpdates.get(key);
  if (seenAt !== undefined && now - seenAt < UPDATE_TTL_MS) return false;
  seenUpdates.set(key, now);
  if (seenUpdates.size > 10_000) {
    for (const [k, at] of seenUpdates) if (now - at >= UPDATE_TTL_MS) seenUpdates.delete(k);
  }
  return true;
}

/** A log timestamp on the shop's clock — Asia/Yangon unless the shop set another zone
 *  (the webhook runs inside inShopZone), named so a reader never has to guess. */
export function logTimestamp(at: Date): string {
  const zone = shopZone();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const v = (type: string) => parts.find((x) => x.type === type)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")} ${v("hour")}:${v("minute")}:${v("second")} ${zone}`;
}

/** Run `fn` with `token` as the active bot for any sendMessage/etc. calls inside it. */
export function withBotToken<T>(token: string, fn: () => Promise<T>): Promise<T> {
  return tokenContext.run(token, fn);
}

function activeToken(): string {
  const token = tokenContext.getStore();
  if (!token) throw new Error("No Telegram bot token in context — call within withBotToken()");
  return token;
}

const REQUEST_TIMEOUT_MS = 10_000;

// Throws on failure — used by setup/admin calls (setWebhook, getMe) where the
// caller needs to know something actually went wrong instead of failing
// silently.
async function call<T = unknown>(token: string, method: string, payload: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(redactSecrets(String(data.description ?? `${method} failed`)));
  return data.result as T;
}

// Non-throwing wrapper for in-conversation sends: a Telegram API hiccup must
// not abort the business logic — e.g. a withdrawal already committed to the
// database should not roll back just because the confirmation message failed
// to send.
async function callBestEffort<T = unknown>(method: string, payload: Record<string, unknown>): Promise<T | undefined> {
  try {
    return await call<T>(activeToken(), method, payload);
  } catch (e) {
    console.error(`[telegram] ${method} failed:`, redactSecrets(e instanceof Error ? e.message : String(e)));
    return undefined;
  }
}

/** A button carries either a callback or a link, never both — Telegram rejects a button
 *  with neither and ignores one with both. */
export type InlineButton =
  | { text: string; callback_data: string }
  | { text: string; url: string };

export function keyboard(rows: InlineButton[][]): { inline_keyboard: InlineButton[][] } {
  return { inline_keyboard: rows };
}

export function btn(text: string, data: string): InlineButton {
  return { text, callback_data: data };
}

/** A button that opens a link — used to hand a customer straight to the shop's Telegram
 *  rather than making them copy a name out of a message. */
export function linkBtn(text: string, url: string): InlineButton {
  return { text, url };
}

/** A keyboard that stays under the message it came with, and disappears with it. */
export type ReplyMarkup =
  | { inline_keyboard: InlineButton[][] }
  | ReplyKeyboard;

/** A keyboard that replaces the user's own keyboard and stays there between messages —
 *  the buttons remain reachable however far the conversation has scrolled. Private chats
 *  only, which is where customers are. */
export interface ReplyKeyboard {
  keyboard: { text: string }[][];
  resize_keyboard: true;
  is_persistent: true;
}

export async function sendMessage(
  chatId: string,
  text: string,
  opts?: { replyMarkup?: ReplyMarkup; parseMode?: "Markdown" | "HTML" }
) {
  // House style: bold title, divider, boxed sections (telegramFormat.ts).
  // Templates stay plain text; they are dressed here, at the send boundary.
  const dressed = opts?.parseMode && opts.parseMode !== "HTML" ? text : premiumText(text);
  const sent = await callBestEffort("sendMessage", {
    chat_id: chatId,
    text: dressed,
    reply_markup: opts?.replyMarkup,
    parse_mode: opts?.parseMode ?? "HTML",
  });
  // The log says what the bot said, so only a send Telegram accepted is kept —
  // as plain text, the way it reads, without the markup.
  if (sent !== undefined) keep(chatId, stripTelegramHtml(dressed));
  return sent;
}

/** Forward an image by file_id. The slip stays on Telegram's servers — we store the id,
 *  never the bytes, so no customer payment slip lands on our disk. */
export async function sendPhoto(
  chatId: string,
  fileId: string,
  opts?: { caption?: string; replyMarkup?: { inline_keyboard: InlineButton[][] } }
) {
  const sent = await callBestEffort("sendPhoto", {
    chat_id: chatId,
    photo: fileId,
    caption: opts?.caption,
    reply_markup: opts?.replyMarkup,
  });
  if (sent !== undefined) keep(chatId, opts?.caption ? `[photo] ${opts.caption}` : "[photo]");
  return sent;
}

/** An image made here (a QR code), uploaded with the message rather than sent by file_id. */
export async function sendPhotoFile(
  chatId: string,
  png: Buffer,
  opts?: { caption?: string; replyMarkup?: { inline_keyboard: InlineButton[][] } }
) {
  try {
    const form = new FormData();
    form.set("chat_id", chatId);
    form.set("photo", new Blob([new Uint8Array(png)], { type: "image/png" }), "qr.png");
    if (opts?.caption) form.set("caption", opts.caption);
    if (opts?.replyMarkup) form.set("reply_markup", JSON.stringify(opts.replyMarkup));
    const res = await fetch(`https://api.telegram.org/bot${activeToken()}/sendPhoto`, {
      method: "POST", body: form, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(redactSecrets(String(data.description ?? "sendPhoto failed")));
    keep(chatId, opts?.caption ? `[photo] ${opts.caption}` : "[photo]");
    return data.result;
  } catch (e) {
    console.error("[telegram] sendPhoto (upload) failed:", redactSecrets(e instanceof Error ? e.message : String(e)));
    return undefined;
  }
}

export async function sendDocument(
  chatId: string,
  fileId: string,
  opts?: { caption?: string; replyMarkup?: { inline_keyboard: InlineButton[][] } }
) {
  const sent = await callBestEffort("sendDocument", {
    chat_id: chatId,
    document: fileId,
    caption: opts?.caption,
    reply_markup: opts?.replyMarkup,
  });
  if (sent !== undefined) keep(chatId, opts?.caption ? `[document] ${opts.caption}` : "[document]");
  return sent;
}

/** "typing…" at the top of the chat while the bot works on a reply. It clears itself on
 *  the next message or after about five seconds. */
export async function sendChatAction(chatId: string, action: "typing" = "typing") {
  return callBestEffort("sendChatAction", { chat_id: chatId, action });
}

/** Takes a message out of the chat — used for one that holds a secret, such as an API key. */
export async function deleteMessage(chatId: string, messageId: number) {
  return callBestEffort("deleteMessage", { chat_id: chatId, message_id: messageId });
}

export async function answerCallbackQuery(callbackQueryId: string, text?: string, showAlert = false) {
  return callBestEffort("answerCallbackQuery", { callback_query_id: callbackQueryId, text, show_alert: showAlert });
}

// Admin calls: explicit token, real errors — used once when a user saves
// their bot token (to verify it and register the webhook), not from within
// an in-conversation flow.
export async function setWebhook(token: string, url: string, secretToken: string) {
  return call(token, "setWebhook", { url, secret_token: secretToken, allowed_updates: ["message", "callback_query"] });
}

export async function deleteWebhook(token: string) {
  return call(token, "deleteWebhook", {});
}

export async function getMe(token: string) {
  return call<{ id: number; username: string }>(token, "getMe", {});
}

// --- Update payload shapes (only the fields we use) ---
export interface TgUser {
  id: number;
  first_name: string;
  username?: string;
}
export interface TgPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}
export interface TgMessage {
  message_id: number;
  /** When Telegram received it, Unix seconds. Absent on a button's original message
   *  for the tap itself, so a callback log uses the time it was handled. */
  date?: number;
  /** "private" for a one-to-one chat; groups and channels say so. */
  chat: { id: number; type?: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  /** Telegram sends every size it made, smallest first. */
  photo?: TgPhotoSize[];
  /** A slip sent as a file rather than a photo. */
  document?: { file_id: string; mime_type?: string; file_name?: string };
  /** A voice note. The bot cannot transcribe it; it is named in the log with its
   *  length and the sender is asked to type instead. */
  voice?: { file_id: string; duration: number; mime_type?: string };
  audio?: { file_id: string; duration: number; mime_type?: string; title?: string; performer?: string };
  video_note?: { file_id: string; duration: number };
  video?: { file_id: string; duration?: number };
  animation?: { file_id: string };
  sticker?: { file_id: string; emoji?: string };
  /** The buttons under a message the bot sent, as they come back with a button press. */
  reply_markup?: { inline_keyboard?: { text: string; callback_data?: string }[][] };
}
export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}
export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export type NonTextKind = "voice" | "audio" | "video_note" | "video" | "animation" | "sticker" | "photo" | "document" | "other";

/** What a message with no text actually is, for the reply that asks for typing and for
 *  the log line that records it. Null when the message carries text. */
export function nonTextKind(message?: TgMessage): { kind: NonTextKind; duration?: number } | null {
  if (!message || message.text) return null;
  if (message.voice) return { kind: "voice", duration: message.voice.duration };
  if (message.audio) return { kind: "audio", duration: message.audio.duration };
  if (message.video_note) return { kind: "video_note", duration: message.video_note.duration };
  if (message.video) return { kind: "video", duration: message.video.duration };
  if (message.animation) return { kind: "animation" };
  if (message.sticker) return { kind: "sticker" };
  if (message.photo) return { kind: "photo" };
  if (message.document) return { kind: "document" };
  return { kind: "other" };
}

/** A message straight to one chat with an explicit token, throwing on failure — for the
 *  send-only reports bot, whose test button must say plainly when a chat ID is wrong. */
export async function sendMessageWith(token: string, chatId: string, text: string) {
  return call(token, "sendMessage", {
    chat_id: chatId, text: premiumText(text), parse_mode: "HTML", disable_web_page_preview: true,
  });
}

/** Chats that have messaged a bot lately, so a shop can pick a chat ID instead of looking
 *  one up. Only works while the bot has no webhook; Telegram refuses getUpdates then. */
export async function recentChats(token: string): Promise<{ id: string; title: string; type: string }[]> {
  type Chat = { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string };
  const updates = await call<{ message?: { chat: Chat }; channel_post?: { chat: Chat }; my_chat_member?: { chat: Chat } }[]>(token, "getUpdates", { limit: 100, timeout: 0 });
  const chats = new Map<string, { id: string; title: string; type: string }>();
  for (const u of updates) {
    const c = u.message?.chat ?? u.channel_post?.chat ?? u.my_chat_member?.chat;
    if (!c) continue;
    const person = [c.first_name, c.last_name].filter(Boolean).join(" ");
    chats.set(String(c.id), { id: String(c.id), title: c.title || person || c.username || String(c.id), type: c.type });
  }
  return [...chats.values()];
}
