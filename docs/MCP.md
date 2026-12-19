# Mahar POS MCP server

Mahar POS speaks the [Model Context Protocol](https://modelcontextprotocol.io) over
Streamable HTTP, so an AI assistant (Claude Code, Cursor, ChatGPT, …) can read — and,
within the limits you set, change — your shop's data: items, stock, sales, customers,
reports, imports and exports.

- **Endpoint:** `https://app.maharpos.shop/api/mcp`
- **Transport:** stateless JSON-RPC 2.0 over `POST` (no server-sent stream; `GET` answers 405)
- **Auth:** a per-shop bearer token created in **Settings → Account → AI ချိတ်ဆက်ရန်
  (MCP Token)**. There is no session-cookie auth on this endpoint.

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

### Claude Code

```sh
claude mcp add --transport http mahar-pos https://app.maharpos.shop/api/mcp \
  --header "Authorization: Bearer mcp_..."
```

### Cursor and other `mcpServers` clients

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

### ChatGPT (developer mode / custom connector)

Add a custom MCP connector with the endpoint URL above and bearer-token
authentication, pasting the token as the credential. (Availability depends on the
ChatGPT plan and workspace settings.)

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
- Protocol versions negotiated: `2025-03-26`, `2024-11-05`. Methods: `initialize`,
  `ping`, `tools/list`, `tools/call`, `prompts/list` (empty), `resources/list`
  (empty); notifications get `202` with no body; batches are accepted.
- Tests: `tests/mcpServer.test.ts`.
