# Mahar POS MCP server

Mahar POS speaks the [Model Context Protocol](https://modelcontextprotocol.io) over
Streamable HTTP, so an AI assistant (Claude Code, Cursor, ChatGPT, …) can read — and,
within the limits you set, change — your shop's data: items, stock, sales, customers,
reports, imports and exports.

- **Endpoint:** `https://app.maharpos.shop/api/mcp`
- **Server version:** `1.2.0` (`serverInfo.version` in `initialize`, `whoami.server`)
- **Transport:** Streamable HTTP JSON-RPC 2.0 (`POST`; `GET` with
  `Accept: text/event-stream` opens an SSE heartbeat stream; `DELETE` ends a session).
  Protocol versions: `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`.
- **Auth, two ways:** (1) OAuth 2.1 — claude.ai / ChatGPT custom connectors discover
  it automatically from the endpoint URL and you approve access in the browser;
  (2) a per-shop bearer token (`mcp_...`) created on the **MCP Server** page
  (menu → Settings → MCP Server) for clients that take a header (Claude Code, Cursor,
  Windsurf, Gemini CLI, VS Code).

## Create a token

1. Open **Menu → Settings → MCP Server** (needs the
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
| `admin`  | Everything above (destructive tools still need confirmation)  |

`tools/list` only advertises the tools the token's scopes allow, and `tools/call`
enforces the same check. Destructive tools additionally require the
preview/confirm flow below (after explaining the change to the user) — for
every token, `admin` included. A token limited to some branches cannot read or change other
branches (see "Branch errors").

### Fine-grained scopes

Alongside the coarse scopes above, a token can carry fine-grained,
area-scoped permissions. A fine scope grants **only its own area** — e.g. a
`finance:read` token can read wallets and reports but not customers or stock.
Coarse `read`/`write`/`sale` keep working exactly as before and cover their
areas broadly; `admin` implies everything. Fine and coarse scopes can be
mixed on one token; the effective permission is the union.

| Fine scope        | Area it opens                                                        |
| ----------------- | -------------------------------------------------------------------- |
| `finance:read`    | Wallets, biller balances/audit, income/expense, payables, reports, dashboard money figures |
| `hr:read`         | Staff list, attendance and payroll **aggregates**                    |
| `customers:read`  | Customers, suppliers, credit balances/records                        |
| `inventory:read`  | Items, categories, stock levels, stock counts/transfers, IMEI lookup |
| `pos:read`        | Sales and purchase history/detail, best sellers                      |
| `repairs:read`    | Repair jobs, partner jobs                                            |
| `pos:write`       | Create/cancel sales, collect credit, record purchases               |
| `finance:write`   | Record income/expense, wallet transfer/adjust, biller top-up, pay supplier/repair |
| `inventory:write` | Create/update items, adjust stock                                    |
| `customers:write` | Create/update customers, collect credit                              |
| `suppliers:read` / `suppliers:write` | Supplier list / create-update suppliers           |
| `repairs:write`   | Create/update repair jobs, collect repair money                      |
| `partners:read` / `partners:write`   | Partner repair jobs / update them                 |
| `reports:read`    | Dashboard, reports, daily-close status                               |
| `hr:write`        | Staff-area writes                                                    |
| `audit:read`      | `list_audit_logs` only (also unlocked by `admin`; coarse `read` does not) |

In Settings → Account the MCP Token card offers the fine scopes as their own
checkbox group under the coarse scopes, so a token can be limited to, say,
`inventory:read` + `pos:read` for a stock-and-sales reporting assistant with
no access to money or customers. Call the `whoami` tool (below) to see which
scopes and branches the connected token actually has.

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
always shows exactly what that token can do. Tools may also declare an
`outputSchema` describing their result; tools without one advertise a generic
object schema. In categories, the server offers:

71 tools in total, plus `whoami` (72 advertised):

- **`whoami`** — who this token is: business/shop name, token name, its
  scopes (coarse and fine-grained) and the branches it may touch (all
  branches, or the specific branch ids/names). Any valid token may call it;
  use it first when a call fails with a scope or branch error, to see what
  the token actually allows instead of guessing.
- **Annotations:** every read tool and every export tool is advertised with
  `readOnlyHint: true` and `idempotentHint: true` — safe to retry and safe
  to call without asking the user first. Write tools advertise
  `readOnlyHint: false`; destructive ones also `destructiveHint: true`.

- **Read (37)** — `dashboard_summary`, `list_items`, `get_item`, `stock_levels`,
  `list_customers`, `list_suppliers`, `sales_history`, `sale_detail`,
  `list_purchases`, `reports_summary`, `list_repairs`, `partner_jobs`,
  `list_wallets`, `biller_balances`, `biller_audit`, `credit_balances`,
  `staff_list`, `branches`, `list_categories`, plus:
  - `list_income_expense` — income/expense entries (the list side of
    `record_income` / `record_expense`).
  - `list_payables` — supplier payables with remaining balances (find the
    `payableId` for `pay_supplier` here).
  - `best_selling_items` — best sellers by quantity/revenue for a range.
  - `purchase_detail` — one purchase with its lines, IMEIs and due date.
    `list_purchases`/`purchase_detail` `paymentStatus`, `paid` and
    `balanceDue` include money paid later on the linked payable
    (`paidAtPurchase` + `paidSince`), and the `payment_status` filter
    matches that computed status. `list_suppliers` includes CREDITOR
    contacts (e.g. a person saved by `create_payable`), not only SUPPLIER.
  - `wallet_ledger` — movements in one wallet.
  - `get_repair` — one repair job in full.
  - `lookup_imei` — find a serial/IMEI across stock, sales and purchases.
  - `list_credit_records` — individual credit records with their ids (the
    `receivableId` `collect_credit` accepts), not just per-customer totals.
  - `list_audit_logs` — the audit trail (`audit:read` or `admin`), including
    MCP writes (module `mcp`, action `mcp.<tool>`, with actor, token,
    `requestId` and timestamp).
  - `list_pawns` — pawn tickets (status, overdue filter, principal/due date).
  - `money_service_summary` — money-transfer/cash-out totals by kind plus the
    transactions.
  - `daily_close_status` — per-branch daily-close state for a date
    (`NOT_STARTED` when a branch has no close record yet).
  - `list_stock_counts` — stocktakes with line/counted-line counts.
  - `list_part_orders` — spare-part orders (TODO / ORDERED / RECEIVED).
  - `attendance_summary` — attendance day counts by status and per staff
    member (names and counts only).
  - `payroll_summary` — payroll totals/counts for a month, outstanding
    advances and bonuses. Aggregates only: no individual's salary, national
    ID, date of birth or pay account.
  - `list_stock_transfers` — branch-to-branch transfers with lines and value.
  - `list_trade_ins` — second-hand phones bought in, with each unit's IMEI
    and QC state.
- **Write (24)** — `create_item`, `update_item`, `upload_item_image`,
  `delete_item_image` (destructive),
  `set_item_online_visibility`, `create_credit`, `create_payable`,
  `adjust_stock`,
  `create_customer`, `update_customer`, `create_supplier`, `update_supplier`,
  `record_expense`,
  `record_income`, `create_repair`, `update_repair_status`,
  `partner_job_update`, `wallet_transfer`, `wallet_adjust` (destructive),
  `biller_topup`, `purchase_create` (its `purpose` SALE/SERVICE is the report
  side: omit it and the supplier's `supplier_type` decides; a supplier with no
  type set returns an error asking Sale or Service — ask the user, pass
  `purpose`, and save it via `update_supplier`; a purchase is always recorded
  on today, shop time — a past/future `date` is ignored and reported back
  as `dateNote`; the paid part is filed automatically as the
  outgoing/expense record (Daily Sale/Service, result `expenseId`) — do not
  add another expense for it), `link_purchase_expense`, plus:
  - `link_purchase_expense` — backfill an existing paid purchase
    (`purchaseId` or `txnNo` like `PUR-000027`) whose wallet already shows
    the purchase payment outgoing but which has no expense record. Creates/
    links the Daily Sale/Service Expense (amount = paid amount, date =
    purchase date, description carries the PUR number and supplier) moving
    **no wallet money** — never use `record_expense` for this, it deducts
    the wallet again. One expense per purchase; repeating returns the
    existing one. Older purchases allowed.
  - `pay_supplier` — pay a supplier, reducing the payable (unlike
    `record_expense` with `supplierId`, which only tags an expense). By
    `payableId`, or by `supplierId` + amount applied to the oldest open
    payables first.
  - `pay_repair` — collect a repair payment without delivering the job
    (full balance by default, or a part payment).
  - `upload_item_image` — add an Online Shop photo to an item: exactly one of
    `externalImageUrl` (link only, no bytes stored — Google Drive share link
    shared anyone-with-the-link, a Google Sheet cell link or `=IMAGE(...)`
    formula, or any public https image; preferred so data stays small),
    `dataUrl`, `imageBase64` (+ optional `mimeType`), or `imageUrl` (fetched
    and stored; public http/https only, private/local hosts and non-default
    ports refused, redirects re-checked). Stored bytes are JPEG/PNG/WebP, at
    most 400 KB, max 4 per item; the bytes must really be the declared format. `onlineVisible: true`
    publishes the item in the same call. `set_item_online_visibility`
    (`itemId` or `itemIds` up to 500) shows/hides items in bulk, and
    `update_item`/`create_item` also take `onlineVisible`. `list_items`
    filters with `online_visible` and items carry `onlineVisible`,
    `imageCount` and `images` urls.
  - `delete_item_image` — delete one photo by `imageId` (from
    `images[].id`; optional `itemId` guard). Destructive: needs
    `confirm: true` or a preview confirmToken.
  - `create_credit` / `create_payable` — record a new receivable/payable:
    `customerId`/`supplierId` or `person: {name, phone}` (saved as a
    DEBTOR/CREDITOR, matched by phone), `amount`, optional `branchId`,
    `date`, `dueDate`, `currency`, `reference`, `notes`. Without `walletId`
    it is a record only (credit sale, supplier credit, opening balance);
    with `walletId` it is a cash loan — money leaves that wallet
    (`create_credit`) or enters it (`create_payable`) immediately. Collect
    with `collect_credit`, repay with `pay_supplier`.
- **Sale (3)** — `create_sale` (idempotency `clientRef` required),
  `cancel_sale` (destructive), `collect_credit`.
  - **Tax (အခွန်):** `create_sale` takes optional `apply_tax` — omit it to
    follow the shop's tax setting (rate/name/mode from Settings; EXCLUSIVE
    adds tax on top, INCLUSIVE means prices already contain it), `true`
    forces tax on (refused while tax is switched off in Settings), `false`
    sells without tax. Sale results (`create_sale`, `sales_history`,
    `sale_detail`) carry `taxAmount` (currency units), `taxRate` (percent),
    `taxName` and `taxMode`; `sales_history` totals add `taxCollected`, and
    `export_sales_csv` has `tax_amount`/`tax_rate`/`tax_name`/`tax_mode`
    columns. Tax collected is never counted as income or profit.
- **Import (2)** — `import_items_csv`, `import_customers_csv` (per-row report).
  **Limits:** at most **1,000 rows** are processed per call; extra rows are
  not imported and the result flags the truncation with a note — split a
  larger file into chunks of 1,000 rows and import each chunk. Each call is
  also subject to the per-token rate limit below, so pace large imports.
  `dry_run` **defaults to true**: a call with no `dry_run`
  only reports what would happen; pass `dry_run: false` explicitly to write
  (writing imports go through the destructive preview/confirm flow).
  Note item import **sets** stock to the file's count rather than adding to it.
  The item `unit` column (`unit`/`uom`/`ယူနစ်`) is saved — matched
  case-insensitively and created if new; an empty cell keeps an existing
  item's unit, and a new item with no unit gets the shop's `pcs`.
  `create_item`/`update_item` take the same `unit` name (or `unitId`;
  `update_item` accepts `unit: null` to clear), and `export_items_csv`
  includes the `unit` column so exports round-trip through the import.
- **Export (5)** — `export_items_csv`, `export_sales_csv`,
  `export_customers_csv`, `export_stock_csv`, `export_report_csv`
  (5,000-row cap, truncation flagged).

Print jobs/receipts deliberately have no MCP tool: they carry whole receipt
HTML and are cleared after a day, so there is nothing useful to read back.

### Pagination

List tools take `limit` (default 50, max 200) and `offset` (default 0), and
report `total`, `offset`, `limit`, `hasMore` and `nextOffset` in the result.
To read everything, repeat the call with `offset` set to the previous
`nextOffset` until `hasMore` is false. (`payroll_summary` is aggregates only,
so it does not paginate.)

### Contacts and branches

A token limited to some branches still sees contacts with **no branch**
(`branchId` null — they belong to the whole business), matching the CSV
exports; the same rule applies to other branch-null records such as money
service entries. `list_customers` includes **DEBTOR** contacts as well as
CUSTOMER ones, so people who owe credit are findable there.

### Naming

The flag for including inactive rows is `include_inactive` (default false)
everywhere; the camelCase `includeInactive` is accepted as an alias where it
was used before (e.g. `export_items_csv`, whose default is still true). The
same aliasing applies to `customer_id`/`customerId`, `item_id`/`itemId`,
`supplier_id`/`supplierId`, `payment_status`/`paymentStatus` and
`imei`/`serial`. Passing **both** spellings with **different** values is an
error (`ALIAS_CONFLICT`) rather than silently preferring one — pass only one
spelling. Both spellings with the same value is accepted.

Money-amount arguments that must be positive declare
`"exclusiveMinimum": 0` in their JSON Schema (and reject `0`/negative values
server-side), so clients can validate before calling.

### Write safety: idempotency and confirmation

- **Idempotency (all writes):** every write tool accepts a `clientRef`
  idempotency key (`create_sale` requires one). Repeating a call with the
  same `clientRef` returns the original result with `idempotent: true`
  instead of writing twice, so a retry after a timeout or network drop is
  always safe. Use a fresh `clientRef` (e.g. a UUID) per distinct operation —
  reusing one for a different operation returns the first operation's result.
  Send `clientRef` on **every** write, not just sales.
- **Destructive preview + confirm:** destructive tools (`wallet_adjust`,
  `cancel_sale`, `wallet_transfer`, `adjust_stock`) require confirmation for
  **every** token, `admin` included. The safe flow is two steps:
  1. **Preview:** call the tool with its normal arguments plus
     `"preview": true`. Nothing is written; the result describes exactly
     what would change and carries a `confirmToken` bound to that tool,
     business and argument set, valid for **5 minutes**.
  2. **Confirm:** after explaining the preview to the user and getting their
     go-ahead, repeat the same call with the same arguments (without
     `preview`) plus `"confirmToken": "<token from the preview>"`. Where the
     tool requires a `"reason"` (`adjust_stock`, `wallet_adjust`,
     `cancel_sale`), include the human-readable reason in both calls — it is
     written to the audit log / stock movement. The change is applied only
     then. (Passing `"confirm": true` instead of a `confirmToken` also
     executes, for clients that already confirmed with the user out of band;
     the preview flow is preferred because it shows the exact effect first.)
  A `confirmToken` does not work with different arguments or after it
  expires — if it is rejected, start again from the preview step. Never
  confirm a destructive change the user has not seen.
- Every write is audit-logged as `mcp.<tool>` (with the `reason` for
  destructive ones) and can be read back with `list_audit_logs`.

### Errors

Tool failures are **structured**: the result has `isError: true`, a text
message a model can read and act on, and a machine-readable error object in
`structuredContent` of the shape:

```json
{ "error": { "code": "NOT_FOUND", "message": "BRANCH_NOT_FOUND: branchId \"…\" does not exist in this shop; call the branches tool for valid branch ids", "retryable": false, "requestId": "…" } }
```

`code` is stable — branch on it, not on the message text. `field` names the
offending argument when there is one, `retryable` says whether repeating the
same call later may succeed, and `requestId` correlates with the
`x-request-id` response header and server logs. Some messages also start
with a more specific marker (e.g. `BRANCH_NOT_FOUND`, `ALIAS_CONFLICT`) for
clients that only read text. Codes include:

| Code                | Meaning / what to do                                             |
| ------------------- | ---------------------------------------------------------------- |
| `NOT_FOUND` (message `BRANCH_NOT_FOUND: …`) | `branchId` is malformed or no such branch in this shop — call `branches` for valid ids |
| `BRANCH_NOT_ALLOWED` (message `BRANCH_FORBIDDEN: …`) | The branch exists but is outside this token's allowed branches — call `whoami` to see the allowed set |
| `CONFLICT` (message `ALIAS_CONFLICT: …`) | Both spellings of an aliased argument were passed with different values — pass one |
| `VALIDATION_ERROR`  | Arguments failed schema validation (missing/invalid fields)      |
| `SCOPE_REQUIRED`    | Token lacks the scope this tool needs (details name the accepted scopes) |
| `CONFIRMATION_REQUIRED` | Destructive tool called without confirmation — do the preview step first |
| `RATE_LIMITED`      | Too many requests for this token — wait for `Retry-After`        |

A tool that fails for another known reason returns a plain message (e.g.
"Give id or code (SKU/barcode)"). An unexpected failure returns the error
name, a Prisma error code when there is one (e.g. `[P2022]`), and the
message with secrets/tokens/passwords redacted and stack traces removed —
enough to see *why* it failed without leaking credentials. The full error is
logged server-side. The Bot API returns the same sanitized detail in its
`error.message` with status 500.

### Branch errors

Every tool that takes a `branchId` argument validates it the same way,
before running: a malformed id, or an id that is not a branch of this shop,
fails with a `BRANCH_NOT_FOUND` message (structured code `NOT_FOUND`); a
real branch of the shop that the token is not allowed to touch fails with a
`BRANCH_FORBIDDEN` message (structured code `BRANCH_NOT_ALLOWED`). (Previously an unknown
`branchId` silently returned empty results.) Omitting `branchId` is always
fine — the token's branch scope then applies (all branches when the token
has none picked). Contacts and other branch-null records remain visible to
branch-limited tokens, as described under "Contacts and branches".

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
  Responses carry `RateLimit-Limit`, `RateLimit-Remaining` and
  `RateLimit-Reset` (seconds until the window resets) headers so clients can
  pace themselves; a `429` also carries `Retry-After` (seconds to wait
  before retrying).
- Every token is bound to one business; there is no cross-shop access. Token
  creation and revocation are written to the audit log.
- Prefer an expiry (30/90/365 days) for tokens you hand to other people or tools,
  and the narrowest scopes and branches that work.

## For developers

- Core: `src/lib/mcp/` — `types.ts` (contract, incl. `safeErrorDetail`),
  `auth.ts` (token hashing, auth, rate limit), `server.ts` (JSON-RPC dispatch),
  `readTools.ts` / `extraReadTools.ts` / `writeTools.ts` (the tool registry),
  `bot.ts` (the REST Bot API).
- Route: `src/app/api/mcp/route.ts`; token management:
  `src/app/api/v1/mcp-tokens/` (`settings.manage`); model `McpToken` in
  `prisma/schema.prisma`.
- Protocol versions negotiated: `2025-11-25`, `2025-06-18`, `2025-03-26`,
  `2024-11-05`. Methods: `initialize`, `ping`, `tools/list` (cursor pagination),
  `tools/call`, `prompts/list`, `prompts/get`, `resources/list`,
  `resources/templates/list`, `resources/read`; notifications get `202` with
  no body; batches are accepted. **Prompts and resources** are advertised
  through those list methods (filtered by the token's scopes, like tools) —
  clients should discover them at connect time rather than hard-coding names.
- **Stateless sessions:** the server keeps no per-session state. `initialize`
  issues an `Mcp-Session-Id` for clients that track one, and any session id a
  client sends back is accepted as-is; calls also work with no session id at
  all (e.g. Grok/xAI remote MCP). `DELETE` ends a session and always answers
  `204` once authenticated — there is nothing server-side to tear down, and
  the token itself stays valid until it expires or is revoked.
- **SSE heartbeat:** `GET` with `Accept: text/event-stream` opens a
  server-sent-events stream. The server sends no notifications of its own, so
  the stream carries only a `: connected` comment followed by `: heartbeat`
  comments every 15 seconds to keep strict clients and proxies from timing
  the connection out. POST answers are always plain JSON, never SSE-only.
- OAuth: discovery at `/.well-known/oauth-protected-resource[/api/mcp]` and
  `/.well-known/oauth-authorization-server`; dynamic client registration
  `/oauth/register`; authorization code + PKCE (S256) at `/oauth/authorize`
  (consent needs `settings.manage`); `/oauth/token` issues a 1-hour `mcp_...`
  access token plus a rotating 30-day refresh token; `/oauth/revoke` revokes
  either. Codes are single-use (5 min); only SHA-256 hashes are stored; grants
  are audit-logged. Models: `McpOAuthClient`, `McpOAuthCode`, `McpOAuthRefresh`.
- Tests: `tests/mcpServer.test.ts`, `tests/mcpOauth.test.ts`,
  `tests/mcpReview.test.ts` (error sanitization, extra tools, pagination),
  `tests/mcpAuditC.test.ts` (branch validation, alias conflicts, read-tool
  annotations), `tests/mcpAuditA.test.ts`, `tests/mcpAuditB.test.ts`,
  `tests/mcpReaudit.test.ts`, `tests/mcpUnit.test.ts`,
  `tests/mcpItemImageCredit.test.ts` (item images, online visibility,
  credit/payable creation) and `tests/botApi.test.ts`.

## Changelog

- **1.2.0** (2026-12-30) — Online Shop and credit tools:
  `upload_item_image` (including link-only external images),
  `set_item_online_visibility`, `delete_item_image`, `create_credit` and
  `create_payable`; purchase payment status now includes later payable
  payments, duplicate category names resolve to the category holding the
  most items, and `list_suppliers` includes CREDITOR contacts.
- **1.1.0** (2026-12-20) — re-audit fixes: write-tool annotations corrected
  (`update_repair_status` is no longer advertised read-only/idempotent;
  read-only is decided by scope alone); `list_audit_logs` explicitly unlocked
  by `audit:read` (or `admin`) and returns actor/tool/token/`requestId`/
  timestamp for MCP writes, which now record the request id; guide resource
  and initialize instructions updated (destructive preview/`confirmToken` for
  every token incl. admin, batch-request policy, stateless sessions);
  `tools/list` descriptions trimmed (detail moved to `maharpos://guide`).
- **1.0.0** — initial MCP server (tools, OAuth, fine scopes, prompts/resources).
