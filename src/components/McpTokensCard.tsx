"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Plug, TriangleAlert } from "lucide-react";
import { api } from "@/lib/client";
import { Button, Card, CardTitle, ConfirmDialog, Input, Select, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";

const ENDPOINT = "https://app.maharpos.shop/api/mcp";
const BOT_BASE = "https://app.maharpos.shop/api/bot";

function grokSnippet(token: string) {
  return [
    "from xai_sdk.tools import mcp",
    "",
    "tools = [mcp(",
    `    server_url="${ENDPOINT}",`,
    '    server_label="mahar-pos",',
    `    authorization="Bearer ${token}",`,
    ")]",
  ].join("\n");
}

function botCurl(token: string) {
  return `curl ${BOT_BASE}/summary -H "Authorization: Bearer ${token}"`;
}

const SCOPES = [
  { key: "read", label: "ဖတ်ရန်", hint: "အချက်အလက် ကြည့်ရုံသာ" },
  { key: "write", label: "ရေးရန်", hint: "ပစ္စည်း၊ ဖောက်သည် ထည့်/ပြင်" },
  { key: "sale", label: "အရောင်း", hint: "အရောင်း ဖန်တီး၊ ပြန် ဖျက်" },
  { key: "import", label: "Import", hint: "CSV ဖိုင် သွင်းရန်" },
  { key: "export", label: "Export", hint: "CSV ဖိုင် ထုတ်ရန်" },
  { key: "admin", label: "Admin", hint: "အကုန်လုံး လုပ်ခွင့်" },
] as const;

/** Fine-grained scopes, offered alongside the coarse ones above. A fine
 *  scope grants only its own area (e.g. finance:read sees wallets/reports
 *  but not customers); coarse read/write/sale keep working as before. */
const FINE_SCOPES = [
  { key: "finance:read", label: "ငွေကြေး ဖတ်", hint: "Wallet၊ အဝင်/အထွက်၊ အစီရင်ခံစာ" },
  { key: "hr:read", label: "ဝန်ထမ်း ဖတ်", hint: "တက်ရောက်မှု၊ လစာ အကျဉ်း" },
  { key: "customers:read", label: "ဖောက်သည် ဖတ်", hint: "ဖောက်သည်၊ အကြွေးစာရင်း" },
  { key: "inventory:read", label: "ပစ္စည်း ဖတ်", hint: "ပစ္စည်း၊ လက်ကျန်" },
  { key: "pos:read", label: "အရောင်း ဖတ်", hint: "အရောင်း၊ ဝယ်ယူ မှတ်တမ်း" },
  { key: "repairs:read", label: "ပြင်ဆင် ဖတ်", hint: "ပြင်ဆင်မှု မှတ်တမ်း" },
  { key: "pos:write", label: "အရောင်း ရေး", hint: "အရောင်း ဖန်တီး/ပြင်" },
  { key: "finance:write", label: "ငွေကြေး ရေး", hint: "ငွေဝင်/ထွက် မှတ်တမ်း" },
  { key: "inventory:write", label: "ပစ္စည်း ရေး", hint: "ပစ္စည်း၊ လက်ကျန် ပြင်" },
  { key: "customers:write", label: "ဖောက်သည် ရေး", hint: "ဖောက်သည် ထည့်/ပြင်၊ အကြွေး ကောက်" },
  { key: "suppliers:read", label: "ပစ္စည်းပေးသူ ဖတ်", hint: "Supplier စာရင်း" },
  { key: "suppliers:write", label: "ပစ္စည်းပေးသူ ရေး", hint: "Supplier ထည့်/ပြင်" },
  { key: "repairs:write", label: "ပြင်ဆင် ရေး", hint: "Repair ထည့်/ပြင်" },
  { key: "partners:read", label: "Partner ဖတ်", hint: "Partner repair စာရင်း" },
  { key: "partners:write", label: "Partner ရေး", hint: "Partner repair ပြင်" },
  { key: "reports:read", label: "အစီရင်ခံစာ ဖတ်", hint: "Dashboard၊ report" },
  { key: "hr:write", label: "ဝန်ထမ်း ရေး", hint: "ဝန်ထမ်း မှတ်တမ်း" },
  { key: "audit:read", label: "Audit ဖတ်", hint: "Audit log ကြည့်ရန်" },
] as const;

type ScopeKey = (typeof SCOPES)[number]["key"] | (typeof FINE_SCOPES)[number]["key"];

interface McpTokenRow {
  id: string;
  name: string;
  scopes: string[];
  branchIds: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

function scopeLabel(key: string) {
  return (
    SCOPES.find((s) => s.key === key)?.label ??
    FINE_SCOPES.find((s) => s.key === key)?.label ??
    key
  );
}

function when(iso: string | null) {
  if (!iso) return "မသုံးရသေး";
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function whenShort(iso: string | null) {
  if (!iso) return "မသုံးရသေး";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "2-digit",
  });
}

const TOKEN_PAGE_SIZE = 8;

function isDead(t: McpTokenRow) {
  return Boolean(t.revokedAt) || (t.expiresAt !== null && new Date(t.expiresAt) <= new Date());
}

function configJson(token: string) {
  return JSON.stringify(
    {
      mcpServers: {
        "mahar-pos": {
          type: "http",
          url: ENDPOINT,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2
  );
}

/** Settings → Account: API tokens that let an AI assistant (Claude Code, Cursor, ChatGPT)
 *  use this shop over MCP. The token is shown once, when created; only its hash is kept. */
export function McpTokensCard() {
  const { branches } = useAuth();
  const { push } = useToast();
  const [tokens, setTokens] = useState<McpTokenRow[] | null>(null);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<ScopeKey[]>(["read"]);
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [expiresInDays, setExpiresInDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<McpTokenRow | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showDead, setShowDead] = useState(false);
  const [tokenPage, setTokenPage] = useState(0);
  const [expandedToken, setExpandedToken] = useState<string | null>(null);

  const load = useCallback(() => {
    api<McpTokenRow[]>("/api/v1/mcp-tokens")
      .then(setTokens)
      .catch((e) => push(e instanceof Error ? e.message : "Token စာရင်း ဖတ်မရပါ", "error"));
  }, [push]);
  useEffect(load, [load]);

  function toggle<T extends string>(list: T[], value: T, set: (next: T[]) => void) {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  function scopeCheckbox(
    s: { key: ScopeKey; label: string; hint: string },
    showKey = false,
  ) {
    return (
      <label
        key={s.key}
        className="flex cursor-pointer items-start gap-2 rounded-lg border border-gray-200 px-2 py-1.5 text-sm dark:border-white/15"
      >
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
          checked={scopes.includes(s.key)}
          onChange={() => toggle(scopes, s.key, setScopes)}
        />
        <span className="min-w-0">
          <span className="block font-medium leading-tight">
            {s.label}
            {showKey && (
              <code className="ml-1 text-[10px] font-normal text-gray-400 dark:text-zinc-500">{s.key}</code>
            )}
          </span>
          <span className="block text-xs leading-tight text-gray-500 dark:text-zinc-400">{s.hint}</span>
        </span>
      </label>
    );
  }

  function copy(text: string, what: string) {
    navigator.clipboard?.writeText(text)
      .then(() => push(`${what} ကူးပြီးပါပြီ`))
      .catch(() => push("ကူးမရပါ၊ ကိုယ်တိုင် ရွေးပြီး ကူးပါ", "error"));
  }

  async function create() {
    if (!name.trim() || !scopes.length) return;
    setBusy(true);
    try {
      const row = await api<McpTokenRow & { token: string }>("/api/v1/mcp-tokens", {
        method: "POST",
        body: {
          name: name.trim(),
          scopes,
          branchIds,
          expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
        },
      });
      setCreated({ name: row.name, token: row.token });
      setName("");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Token ဖန်တီးမရပါ", "error");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(row: McpTokenRow) {
    try {
      await api(`/api/v1/mcp-tokens/${row.id}`, { method: "DELETE" });
      if (created?.name === row.name) setCreated(null);
      push("Token ပိတ်ပြီးပါပြီ");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "Token ပိတ်မရပါ", "error");
    }
  }

  const snippetToken = created?.token ?? "mcp_...";

  const sortedTokens = [...(tokens ?? [])].sort((a, b) => {
    const deadDiff = Number(isDead(a)) - Number(isDead(b));
    if (deadDiff !== 0) return deadDiff;
    return (b.lastUsedAt ?? b.createdAt).localeCompare(a.lastUsedAt ?? a.createdAt);
  });
  const deadCount = sortedTokens.filter(isDead).length;
  const visibleTokens = showDead ? sortedTokens : sortedTokens.filter((t) => !isDead(t));
  const tokenPageCount = Math.max(1, Math.ceil(visibleTokens.length / TOKEN_PAGE_SIZE));
  const safeTokenPage = Math.min(tokenPage, tokenPageCount - 1);
  const pagedTokens = visibleTokens.slice(
    safeTokenPage * TOKEN_PAGE_SIZE,
    safeTokenPage * TOKEN_PAGE_SIZE + TOKEN_PAGE_SIZE,
  );

  return (
    <Card className="space-y-3">
      <CardTitle
        icon={Plug}
        title="AI ချိတ်ဆက်ရန် (MCP Token)"
        hint="Claude Code၊ Cursor၊ ChatGPT စတဲ့ AI က ဒီဆိုင်ရဲ့ အချက်အလက်ကို ဖတ်/ရေးနိုင်အောင် Token ဖန်တီးပါ။"
      />

      {created && (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
          <p className="flex items-start gap-1.5 text-sm font-medium text-amber-900 dark:text-amber-200">
            <TriangleAlert size={16} className="mt-0.5 shrink-0" />
            ဒီ Token ကို အခုတစ်ခါပဲ ပြပါမယ်။ ကူးပြီး လုံခြုံတဲ့နေရာမှာ သိမ်းထားပါ၊ နောက်တစ်ခါ ပြန်ကြည့်လို့ မရတော့ပါ။
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-white px-2 py-1.5 text-xs dark:bg-night-900">
              {created.token}
            </code>
            <Button size="sm" variant="secondary" onClick={() => copy(created.token, "Token")}>
              <Copy size={14} className="mr-1 inline" />ကူးရန်
            </Button>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setCreated(null)}>
            သိမ်းပြီးပြီ၊ ပိတ်မယ်
          </Button>
        </div>
      )}

      <div className="space-y-3 rounded-lg border border-gray-200 p-3 dark:border-white/15">
        <Input
          label="Token အမည်"
          placeholder="ဥပမာ Claude Code laptop"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div>
          <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-zinc-300">လုပ်ခွင့် (Scope)</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {SCOPES.map((s) => scopeCheckbox(s))}
          </div>
          <span className="mb-1 mt-2.5 block text-xs font-medium text-gray-500 dark:text-zinc-400">
            အသေးစိတ် လုပ်ခွင့် (ကဏ္ဍအလိုက် ဖတ်/ရေး — လိုအပ်တဲ့ ကဏ္ဍပဲ ပေးရန်)
          </span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {FINE_SCOPES.map((s) => scopeCheckbox(s, true))}
          </div>
          {scopes.includes("admin") && (
            <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">
              Admin ဆိုရင် အကုန်လုံး လုပ်နိုင်ပါတယ်။ ကိုယ်တိုင် သုံးတဲ့ စက်အတွက်ပဲ ပေးပါ။
            </p>
          )}
        </div>
        {branches.length > 1 && (
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-zinc-300">
              ဆိုင်ခွဲ (မရွေးရင် ဆိုင်ခွဲအားလုံး)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {branches.map((b) => (
                <label
                  key={b.id}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-200 px-2 py-1.5 text-sm dark:border-white/15"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={branchIds.includes(b.id)}
                    onChange={() => toggle(branchIds, b.id, setBranchIds)}
                  />
                  {b.name}
                </label>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-44 flex-1">
            <Select label="သက်တမ်း" value={expiresInDays} onChange={(e) => setExpiresInDays(e.target.value)}>
              <option value="">သက်တမ်း မကုန်ဆုံး</option>
              <option value="30">30 ရက်</option>
              <option value="90">90 ရက်</option>
              <option value="365">1 နှစ်</option>
            </Select>
          </div>
          <Button disabled={busy || !name.trim() || !scopes.length} onClick={create}>
            <KeyRound size={15} className="mr-1 inline" />
            {busy ? "ဖန်တီးနေသည်…" : "Token ဖန်တီးရန်"}
          </Button>
        </div>
      </div>

      {tokens && tokens.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-gray-500 dark:text-zinc-400">
            <span>Token {visibleTokens.length} ခု{!showDead && deadCount > 0 ? ` (ပိတ်ပြီး/ကုန်ပြီး ${deadCount} ခု ဖျောက်ထား)` : ""}</span>
            {deadCount > 0 && (
              <button
                type="button"
                className="shrink-0 font-medium text-brand-700 hover:underline dark:text-brand-300"
                onClick={() => { setShowDead((v) => !v); setTokenPage(0); }}
              >
                {showDead ? "ပိတ်ပြီး/ကုန်ပြီး ဖျောက်ရန်" : "ပိတ်ပြီး/ကုန်ပြီး ပြရန်"}
              </button>
            )}
          </div>
          {pagedTokens.length > 0 ? (
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 dark:divide-white/10 dark:border-white/15">
              {pagedTokens.map((t) => {
                const dead = isDead(t);
                const expanded = expandedToken === t.id;
                return (
                  <div key={t.id} className="px-2.5 py-1.5 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium" title={t.name}>{t.name}</span>
                      <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none ${dead ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400" : "bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-400"}`}>
                        {t.revokedAt ? "ပိတ်ပြီး" : dead ? "ကုန်ပြီး" : "သုံးနိုင်"}
                      </span>
                      <button
                        type="button"
                        className="shrink-0 text-xs text-gray-500 hover:text-brand-700 hover:underline dark:text-zinc-400 dark:hover:text-brand-300"
                        onClick={() => setExpandedToken(expanded ? null : t.id)}
                        aria-expanded={expanded}
                      >
                        လုပ်ခွင့် {t.scopes.length} ခု
                      </button>
                      <span className="hidden shrink-0 text-xs tabular-nums text-gray-400 dark:text-zinc-500 sm:inline" title={`နောက်ဆုံးသုံးခဲ့သည်: ${when(t.lastUsedAt)}`}>
                        {whenShort(t.lastUsedAt)}
                      </span>
                      {!t.revokedAt && (
                        <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs text-red-600 dark:text-red-400" onClick={() => setRevoking(t)}>
                          ပိတ်ရန်
                        </Button>
                      )}
                    </div>
                    {expanded && (
                      <div className="pt-1 text-xs leading-relaxed text-gray-500 dark:text-zinc-400">
                        {t.scopes.map(scopeLabel).join(", ")}
                        {" · "}
                        {t.branchIds.length
                          ? t.branchIds.map((id) => branches.find((b) => b.id === id)?.name ?? "ဆိုင်ခွဲ").join(", ")
                          : "ဆိုင်ခွဲအားလုံး"}
                        {" · နောက်ဆုံးသုံးခဲ့သည်: "}
                        {when(t.lastUsedAt)}
                        {t.expiresAt && ` · သက်တမ်းကုန်မည်: ${when(t.expiresAt)}`}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-zinc-400">အသုံးပြုနိုင်တဲ့ Token မရှိပါ။</p>
          )}
          {tokenPageCount > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs text-gray-500 dark:text-zinc-400">
              <button
                type="button"
                className="rounded border border-gray-200 px-2 py-1 font-medium disabled:opacity-40 dark:border-white/15"
                disabled={safeTokenPage === 0}
                onClick={() => setTokenPage(safeTokenPage - 1)}
              >
                အရင်
              </button>
              <span className="tabular-nums">{safeTokenPage + 1} / {tokenPageCount}</span>
              <button
                type="button"
                className="rounded border border-gray-200 px-2 py-1 font-medium disabled:opacity-40 dark:border-white/15"
                disabled={safeTokenPage >= tokenPageCount - 1}
                onClick={() => setTokenPage(safeTokenPage + 1)}
              >
                နောက်
              </button>
            </div>
          )}
        </div>
      )}
      {tokens && tokens.length === 0 && (
        <p className="text-sm text-gray-500 dark:text-zinc-400">Token မရှိသေးပါ။ အပေါ်မှာ ဖန်တီးပါ။</p>
      )}

      <div className="space-y-2">
        <Button size="sm" variant="secondary" onClick={() => setShowHelp((v) => !v)}>
          {showHelp ? "ချိတ်နည်း ပိတ်ရန်" : "ချိတ်နည်း ကြည့်ရန်"}
        </Button>
        {showHelp && (
          <div className="space-y-2 text-sm">
            <p className="text-gray-600 dark:text-zinc-300">
              Endpoint: <code className="break-all rounded bg-gray-100 px-1.5 py-0.5 text-xs dark:bg-night-800">{ENDPOINT}</code>
            </p>
            <p className="text-gray-600 dark:text-zinc-300">
              Claude Code ဆိုရင် ဒီ command ကို run ပါ:
            </p>
            <div className="flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all rounded bg-gray-100 px-2 py-1.5 text-xs dark:bg-night-800">
                {`claude mcp add --transport http mahar-pos ${ENDPOINT} --header "Authorization: Bearer ${snippetToken}"`}
              </code>
              <Button
                size="sm"
                variant="secondary"
                className="shrink-0"
                onClick={() => copy(`claude mcp add --transport http mahar-pos ${ENDPOINT} --header "Authorization: Bearer ${snippetToken}"`, "Command")}
              >
                <Copy size={14} />
              </Button>
            </div>
            <p className="text-gray-600 dark:text-zinc-300">
              Cursor စတာတွေဆိုရင် MCP config ဖိုင်ထဲ ဒါကို ထည့်ပါ:
            </p>
            <div className="relative">
              <pre className="overflow-x-auto rounded bg-gray-100 p-2 text-xs dark:bg-night-800">{configJson(snippetToken)}</pre>
              <Button
                size="sm"
                variant="secondary"
                className="absolute right-1.5 top-1.5"
                onClick={() => copy(configJson(snippetToken), "Config")}
              >
                <Copy size={14} />
              </Button>
            </div>
            <p className="text-gray-600 dark:text-zinc-300">
              Muse / claude.ai / ChatGPT ဆိုရင် Connector မှာ URL ပဲ ထည့်ပါ၊ Token မလိုပါ (login approve လုပ်ရုံပါ):
            </p>
            <div className="flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all rounded bg-gray-100 px-2 py-1.5 text-xs dark:bg-night-800">
                {ENDPOINT}
              </code>
              <Button size="sm" variant="secondary" className="shrink-0" onClick={() => copy(ENDPOINT, "URL")}>
                <Copy size={14} />
              </Button>
            </div>
            <p className="text-gray-600 dark:text-zinc-300">
              Grok (xAI) ဆိုရင် Responses API မှာ ဒီလို ထည့်ပါ:
            </p>
            <div className="relative">
              <pre className="overflow-x-auto rounded bg-gray-100 p-2 text-xs dark:bg-night-800">{grokSnippet(snippetToken)}</pre>
              <Button
                size="sm"
                variant="secondary"
                className="absolute right-1.5 top-1.5"
                onClick={() => copy(grokSnippet(snippetToken), "Grok config")}
              >
                <Copy size={14} />
              </Button>
            </div>
            <p className="text-gray-600 dark:text-zinc-300">
              Bot (Telegram / n8n / Make) ဆိုရင် Bot API ကို သုံးပါ — Base URL:{" "}
              <code className="break-all rounded bg-gray-100 px-1.5 py-0.5 text-xs dark:bg-night-800">{BOT_BASE}</code>
            </p>
            <div className="flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all rounded bg-gray-100 px-2 py-1.5 text-xs dark:bg-night-800">
                {botCurl(snippetToken)}
              </code>
              <Button
                size="sm"
                variant="secondary"
                className="shrink-0"
                onClick={() => copy(botCurl(snippetToken), "Bot API curl")}
              >
                <Copy size={14} />
              </Button>
            </div>
            {!created && (
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                mcp_... နေရာမှာ ကိုယ့် Token ကို ထည့်ပါ။ Token အသစ် ဖန်တီးပြီးရင် ဒီနေရာမှာ အလိုအလျောက် ပါလာပါမယ်။
              </p>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        onConfirm={() => revoking && revoke(revoking)}
        title="Token ပိတ်မလား"
        message={
          revoking
            ? `"${revoking.name}" Token ကို ပိတ်လိုက်ရင် အဲဒီ Token သုံးနေတဲ့ AI က ချက်ချင်း သုံးလို့ မရတော့ပါ။ ပြန်ဖွင့်လို့ မရပါ၊ အသစ် ဖန်တီးရပါမယ်။`
            : ""
        }
        confirmLabel="ပိတ်မယ်"
        danger
      />
    </Card>
  );
}
