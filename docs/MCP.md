# Mahar POS MCP server

Mahar POS speaks the [Model Context Protocol](https://modelcontextprotocol.io) over
Streamable HTTP, so an AI assistant (Claude Code, Cursor, ChatGPT, …) can read — and,
within the limits you set, change — your shop's data: items, stock, sales, customers,
reports, imports and exports.

- **Endpoint:** `https://app.maharpos.shop/api/mcp`
- **Transport:** Streamable HTTP JSON-RPC 2.0 (`POST`; `GET` with
  `Accept: text/event-stream` opens an SSE heartbeat stream; `DELETE` ends a session).
  Protocol versions: `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`.
- **Auth, two ways:** (1) OAuth 2.1 — claude.ai / ChatGPT custom connectors discover
  it automatically from the endpoint URL and you approve access in the browser;
  (2) a per-shop bearer token (`mcp_...`) created in **Settings → Account →
  AI ချိတ်ဆက်ရန် (MCP Token)** for clients that take a header (Claude Code, Cursor,
  Windsurf, Gemini CLI, VS Code).

## Create a token

1. Open **Settings → Account** and find the MCP Token card (needs the
   `settings.manage` permission; not available for a shop kept on one device only).
2. Name the token after where it will live (e.g. "Claude Code laptop"), pick its
   **scopes** and, if the shop has branches, which branches it may touch
   (none picked = all branches). Optionally set an expiry.
3. Create it and copy the token at once — it is shown **once**. Only its SHA-256
   hash is stored, so it can never be shown again. Lost it? Revoke it and make a new one.

Give each assistant/device its own token, with the smallest scopes that do the job:
a reporting assistant needs only `read`; reserve `admin` for your own machine.

## Scopes

| Scope    | Allows                                                        |
| -------- | ------------------------------------------------------------- |
| `read`   | Look at items, stock, sales, customers, reports               |
| `write`  | Create/edit items, customers and other records                |
| `sale`   | Create and void sales                                         |
| `import` | Import data (CSV)                                             |
| `export` | Export data (CSV)                                             |
| `admin`  | Everything above, and destructive tools without confirmation  |

`tools/list` only advertises the tools the token's scopes allow, and `tools/call`
enforces the same check. Destructive tools additionally require the caller to pass
`"confirm": true` (after explaining the change to the user), unless the token has
`admin`. A token limited to some branches cannot read or change other branches.

## Connect

### claude.ai / Claude Desktop (custom connector, OAuth)

Settings → Connectors → Add custom connector → paste
`https://app.maharpos.shop/api/mcp`. Claude discovers the OAuth server, opens
Mahar POS in your browser, you sign in and approve the scopes. No token to copy.

### ChatGPT (custom connector, OAuth)

Settings → Connectors → Create → MCP server URL
`https://app.maharpos.shop/api/mcp`, authentication: OAuth. Approve in the
browser as above. (Availability depends on plan/workspace settings.)

### Claude Code (bearer token)

```sh
claude mcp add --transport http mahar-pos https://app.maharpos.shop/api/mcp \
  --header "Authorization: Bearer mcp_..."
```

### Cursor / Windsurf (`mcpServers` JSON)

```json
{
  "mcpServers": {
    "mahar-pos": {
      "type": "http",
      "url": "https://app.maharpos.shop/api/mcp",
      "headers": { "Authorization": "Bearer mcp_..." }
    }
  }
}
```

Windsurf: same JSON in `~/.codeium/windsurf/mcp_config.json` (use `serverUrl`
instead of `url` on older versions).

### Gemini CLI (`~/.gemini/settings.json`)

```json
{
  "mcpServers": {
    "mahar-pos": {
      "httpUrl": "https://app.maharpos.shop/api/mcp",
      "headers": { "Authorization": "Bearer mcp_..." }
    }
  }
}
```

### Grok / xAI (Responses API remote MCP tool)

xAI calls the server itself and sends the token as a Bearer header; answers
are plain JSON (no SSE needed) and no session is required:

```python
from xai_sdk import Client
from xai_sdk.chat import user
from xai_sdk.tools import mcp

client = Client(api_key="xai-...")
chat = client.chat.create(
    model="grok-4",
    tools=[
        mcp(
            server_url="https://app.maharpos.shop/api/mcp",
            server_label="mahar-pos",
            authorization="Bearer mcp_...",
        )
    ],
)
chat.append(user("What sold best this week, and what is low on stock?"))
print(chat.sample().content)
```

The same shape works over raw HTTP (`POST https://api.x.ai/v1/responses`
with `"tools": [{ "type": "mcp", "server_url": "...", "server_label":
"mahar-pos", "authorization": "Bearer mcp_..." }]`). Give Grok its own
token, `read` scope unless it must write.

### Muse (Meta Muse personal agent, custom connector)

Add a custom MCP connector with server URL
`https://app.maharpos.shop/api/mcp`. Muse discovers the OAuth server from
the URL (protected-resource + authorization-server metadata, dynamic client
registration), opens Mahar POS in your browser, and you sign in and approve
the scopes — the same flow as claude.ai/ChatGPT. If your Muse setup asks
for a header instead, use a Settings token: `Authorization: Bearer mcp_...`.

### VS Code Copilot (`.vscode/mcp.json`)

```json
{
  "servers": {
    "mahar-pos": {
      "type": "http",
      "url": "https://app.maharpos.shop/api/mcp",
      "headers": { "Authorization": "Bearer mcp_..." }
    }
  }
}
```

Then ask things like "what sold best this week?", "which items are low on stock?",
or — with the right scopes — "add this item", "record this sale", "export last
month's sales as CSV".

## Tools

The live `tools/list` response is the source of truth for exact tool names,
descriptions and argument schemas — it is filtered by your token's scopes, so it
always shows exactly what that token can do. In categories, the server offers:

44 tools in total:

- **Read (19)** — `dashboard_summary`, `list_items`, `get_item`, `stock_levels`,
  `list_customers`, `list_suppliers`, `sales_history`, `sale_detail`,
  `list_purchases`, `reports_summary`, `list_repairs`, `partner_jobs`,
  `list_wallets`, `biller_balances`, `biller_audit`, `credit_balances`,
  `staff_list`, `branches`, `list_categories`.
- **Write (15)** — `create_item`, `update_item`, `adjust_stock`,
  `create_customer`, `update_customer`, `create_supplier`, `record_expense`,
  `record_income`, `create_repair`, `update_repair_status`,
  `partner_job_update`, `wallet_transfer`, `wallet_adjust` (destructive),
  `biller_topup`, `purchase_create`.
- **Sale (3)** — `create_sale` (idempotency `clientRef` required),
  `cancel_sale` (destructive), `collect_credit`.
- **Import (2)** — `import_items_csv`, `import_customers_csv` (per-row report,
  `dry_run` option, 1,000-row cap).
- **Export (5)** — `export_items_csv`, `export_sales_csv`,
  `export_customers_csv`, `export_stock_csv`, `export_report_csv`
  (5,000-row cap, truncation flagged).

Money amounts in tool arguments and results are in **currency units** (e.g. MMK kyat), not minor units, unless a tool's description
says otherwise — e.g. `1500` is 1,500 kyat.

## Bot API (Telegram / Discord / WhatsApp bots, n8n, Make, Zapier)

Bot builders and webhook platforms that cannot speak MCP get a plain REST
layer over the same tools, with the **same `mcp_...` token** (same scopes,
branches, rate limit and audit log). Send it as `Authorization: Bearer
mcp_...` or, where only a custom header is possible, `x-api-key: mcp_...`.
Base URL: `https://app.maharpos.shop/api/bot`. JSON in, JSON out; errors
are `{ "error": { "code": "...", "message": "..." } }`.

| Endpoint | Scope | What |
| -------- | ----- | ---- |
| `GET /api/bot` | any | Endpoint index + token check (name, scopes, branches) |
| `GET /api/bot/summary` | `read` | Today at a glance (`?branchId=`) |
| `GET /api/bot/items` | `read` | Search items (`?search=`/`?q=`, `category`, `branchId`, `low_stock_only=1`, `limit`) |
| `GET /api/bot/stock` | `read` | Stock per item/branch, lowest first (`?search=`, `branchId`, `low_stock_only=1`, `limit`) |
| `GET /api/bot/sales` | `read` | Sales in a range with totals (`?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId=&search=&limit=`) |
| `GET /api/bot/sales/today` | `read` | Today's sales with totals (`?branchId=&limit=`) |
| `GET /api/bot/repairs` | `read` | Repair jobs, newest first (`?status=DONE&search=&branchId=&limit=`) |
| `POST /api/bot/sale` | `sale` | Create a sale (201). Body = `create_sale` arguments |

```sh
# Today's summary for a Telegram bot command
curl https://app.maharpos.shop/api/bot/summary \
  -H "Authorization: Bearer mcp_..."

# Ring up a sale from n8n/Make (clientRef makes retries safe;
# an Idempotency-Key header works instead of the body field)
curl -X POST https://app.maharpos.shop/api/bot/sale \
  -H "Authorization: Bearer mcp_..." -H "Content-Type: application/json" \
  -d '{"items":[{"itemId":"<item id>","qty":2}],"clientRef":"bot-2026-12-20-001",
       "payment":{"mode":"cash"}}'
```

Money is in currency units, as with MCP. Writes are audit-logged exactly
like MCP tool calls. A bot that only answers questions needs a `read`
token; only give `sale` to a bot that really rings up sales.

## Security notes

- Tokens look like `mcp_…` (32 random bytes). Treat one like a password: anyone
  holding it can act as that token until it expires or is revoked.
- Revoke instantly in Settings; the card also shows when each token was last used,
  so a token used when you did not expect it stands out.
- Rate limit: 120 requests per minute per token (`429` beyond that).
- Every token is bound to one business; there is no cross-shop access. Token
  creation and revocation are written to the audit log.
- Prefer an expiry (30/90/365 days) for tokens you hand to other people or tools,
  and the narrowest scopes and branches that work.

## For developers

- Core: `src/lib/mcp/` — `types.ts` (contract), `auth.ts` (token hashing, auth,
  rate limit), `server.ts` (JSON-RPC dispatch), `readTools.ts` / `writeTools.ts`
  (the tool registry).
- Route: `src/app/api/mcp/route.ts`; token management:
  `src/app/api/v1/mcp-tokens/` (`settings.manage`); model `McpToken` in
  `prisma/schema.prisma`.
- Protocol versions negotiated: `2025-11-25`, `2025-06-18`, `2025-03-26`,
  `2024-11-05`. Methods: `initialize`, `ping`, `tools/list` (cursor pagination),
  `tools/call`, `prompts/list` (empty), `resources/list` (empty); notifications get
  `202` with no body; batches are accepted; `Mcp-Session-Id` is issued on
  `initialize` and accepted statelessly thereafter.
- OAuth: discovery at `/.well-known/oauth-protected-resource[/api/mcp]` and
  `/.well-known/oauth-authorization-server`; dynamic client registration
  `/oauth/register`; authorization code + PKCE (S256) at `/oauth/authorize`
  (consent needs `settings.manage`); `/oauth/token` issues a 1-hour `mcp_...`
  access token plus a rotating 30-day refresh token; `/oauth/revoke` revokes
  either. Codes are single-use (5 min); only SHA-256 hashes are stored; grants
  are audit-logged. Models: `McpOAuthClient`, `McpOAuthCode`, `McpOAuthRefresh`.
- Tests: `tests/mcpServer.test.ts`, `tests/mcpOauth.test.ts`.
