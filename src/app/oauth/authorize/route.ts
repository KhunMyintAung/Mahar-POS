import { requestUserAgent } from "@/lib/requestContext";
import { getAuthUser, can, type AuthUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { MCP_SCOPES, type McpScope } from "@/lib/mcp/types";
import {
  OAUTH_CODE_TTL_SECONDS,
  escapeHtml,
  generateOAuthCode,
  hashOAuthValue,
  parseOAuthScopes,
  parseOAuthStringArray,
  requestOrigin,
} from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/**
 * OAuth 2.1 authorization endpoint for MCP clients.
 *
 * GET validates the request, sends the user to /login when there is no session,
 * then shows a consent page. POST re-validates everything (nothing from the GET
 * is trusted), and on approval issues a one-time code bound to the user's
 * business, the chosen scopes, the user's branches and the PKCE challenge.
 */

interface AuthorizeParams {
  clientId: string | null;
  redirectUri: string | null;
  responseType: string | null;
  /** Raw scope value; null means the client omitted it entirely. */
  scope: string | null;
  state: string | null;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  resource: string | null;
}

function paramsFrom(source: { get(name: string): string | null }): AuthorizeParams {
  return {
    clientId: source.get("client_id"),
    redirectUri: source.get("redirect_uri"),
    responseType: source.get("response_type"),
    scope: source.get("scope"),
    state: source.get("state"),
    codeChallenge: source.get("code_challenge"),
    codeChallengeMethod: source.get("code_challenge_method"),
    resource: source.get("resource"),
  };
}

type Client = {
  clientId: string;
  name: string;
  redirectUris: unknown;
  grantTypes: unknown;
};

type Validation =
  | { ok: true; client: Client; requestedScopes: McpScope[] | null }
  | { ok: false; response: Response };

function htmlPage(status: number, title: string, bodyHtml: string): Response {
  const html = `<!doctype html>
<html lang="my">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0;
         background: #f6f7f9; color: #111827; display: flex; justify-content: center; }
  main { width: 100%; max-width: 26rem; margin: 2rem 1rem; background: #fff;
         border: 1px solid #e5e7eb; border-radius: 0.75rem; padding: 1.25rem; }
  h1 { font-size: 1.125rem; margin: 0 0 0.75rem; }
  p { font-size: 0.9rem; line-height: 1.55; margin: 0.5rem 0; }
  .muted { color: #6b7280; font-size: 0.85rem; }
  fieldset { border: 1px solid #e5e7eb; border-radius: 0.5rem; margin: 1rem 0; padding: 0.75rem; }
  legend { font-size: 0.85rem; font-weight: 600; padding: 0 0.25rem; }
  label.scope { display: flex; gap: 0.5rem; align-items: flex-start; padding: 0.35rem 0;
                font-size: 0.9rem; cursor: pointer; }
  label.scope input { margin-top: 0.2rem; }
  .actions { display: flex; gap: 0.75rem; margin-top: 1rem; }
  button { flex: 1; padding: 0.65rem 1rem; border-radius: 0.5rem; font-size: 0.95rem;
           font-weight: 600; cursor: pointer; }
  button.approve { background: #b45309; border: 1px solid #b45309; color: #fff; }
  button.deny { background: #fff; border: 1px solid #d1d5db; color: #111827; }
  @media (prefers-color-scheme: dark) {
    body { background: #111827; color: #f3f4f6; }
    main { background: #1f2937; border-color: #374151; }
    .muted { color: #9ca3af; }
    fieldset { border-color: #374151; }
    button.deny { background: #1f2937; border-color: #4b5563; color: #f3f4f6; }
  }
</style>
</head>
<body><main>${bodyHtml}</main></body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function errorPage(status: number, messageMy: string, messageEn: string): Response {
  return htmlPage(
    status,
    "Mahar POS — OAuth",
    `<h1>ချိတ်ဆက်၍ မရပါ / Cannot connect</h1>
     <p>${escapeHtml(messageMy)}</p>
     <p class="muted">${escapeHtml(messageEn)}</p>`
  );
}

function redirect(location: string, status = 302): Response {
  return new Response(null, {
    status,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

/** Send an OAuth error back to the client — only ever to a registered redirect_uri. */
function redirectError(
  params: AuthorizeParams,
  error: string,
  description: string
): Response {
  const url = new URL(params.redirectUri as string);
  url.searchParams.set("error", error);
  url.searchParams.set("error_description", description);
  if (params.state) url.searchParams.set("state", params.state);
  return redirect(url.toString());
}

/**
 * Validate everything that does not need a session. Until the redirect_uri is
 * proven registered, errors are shown as a page here and never redirected.
 */
async function validate(
  req: Request,
  params: AuthorizeParams
): Promise<Validation> {
  if (!params.clientId) {
    return {
      ok: false,
      response: errorPage(400, "client_id မပါဝင်ပါ။", "Missing client_id."),
    };
  }
  const client = await prisma.mcpOAuthClient.findUnique({
    where: { clientId: params.clientId },
    select: { clientId: true, name: true, redirectUris: true, grantTypes: true },
  });
  if (!client) {
    return {
      ok: false,
      response: errorPage(
        400,
        "ဤ client ကို မှတ်ပုံတင်ထားခြင်း မရှိပါ။",
        "Unknown client_id. Register the client first."
      ),
    };
  }
  const registered = parseOAuthStringArray(client.redirectUris);
  if (!params.redirectUri || !registered.includes(params.redirectUri)) {
    return {
      ok: false,
      response: errorPage(
        400,
        "redirect_uri သည် မှတ်ပုံတင်ထားသော လိပ်စာနှင့် မကိုက်ညီပါ။",
        "redirect_uri does not exactly match a registered redirect URI."
      ),
    };
  }

  // From here on the redirect_uri is trusted, so errors go back to the client.
  if (params.responseType !== "code") {
    return {
      ok: false,
      response: redirectError(
        params,
        "unsupported_response_type",
        'Only response_type "code" is supported'
      ),
    };
  }
  if (!parseOAuthStringArray(client.grantTypes).includes("authorization_code")) {
    return {
      ok: false,
      response: redirectError(
        params,
        "unauthorized_client",
        "This client is not registered for the authorization_code grant"
      ),
    };
  }
  // PKCE is mandatory in OAuth 2.1, S256 only.
  if (
    !params.codeChallenge ||
    params.codeChallengeMethod !== "S256" ||
    !/^[A-Za-z0-9\-._~]{43,128}$/.test(params.codeChallenge)
  ) {
    return {
      ok: false,
      response: redirectError(
        params,
        "invalid_request",
        "PKCE with code_challenge_method S256 is required"
      ),
    };
  }
  const parsedScopes =
    params.scope === null ? null : parseOAuthScopes(params.scope);
  if (parsedScopes === null && params.scope !== null) {
    return {
      ok: false,
      response: redirectError(
        params,
        "invalid_scope",
        `scope must be a subset of: ${MCP_SCOPES.join(" ")}`
      ),
    };
  }
  if (params.resource !== null) {
    const expected = `${requestOrigin(req)}/api/mcp`;
    if (params.resource.replace(/\/+$/, "") !== expected) {
      return {
        ok: false,
        response: redirectError(
          params,
          "invalid_target",
          `resource must be ${expected}`
        ),
      };
    }
  }
  // An empty scope value counts as omitted: null = "client asked for nothing".
  const requestedScopes =
    parsedScopes && parsedScopes.length ? parsedScopes : null;
  return { ok: true, client, requestedScopes };
}

/** The /oauth/authorize URL for these params, used as the post-login `next`. */
function authorizePath(params: AuthorizeParams): string {
  const query = new URLSearchParams();
  const entries: [string, string | null][] = [
    ["client_id", params.clientId],
    ["redirect_uri", params.redirectUri],
    ["response_type", params.responseType],
    ["scope", params.scope],
    ["state", params.state],
    ["code_challenge", params.codeChallenge],
    ["code_challenge_method", params.codeChallengeMethod],
    ["resource", params.resource],
  ];
  for (const [key, value] of entries) {
    if (value !== null) query.set(key, value);
  }
  return `/oauth/authorize?${query.toString()}`;
}

type SessionCheck =
  | { ok: true; user: AuthUser }
  | { ok: false; response: Response };

async function requireApprover(params: AuthorizeParams): Promise<SessionCheck> {
  const user = await getAuthUser();
  if (!user) {
    const next = encodeURIComponent(authorizePath(params));
    return { ok: false, response: redirect(`/login?next=${next}`) };
  }
  if (!can(user, "settings.manage")) {
    return {
      ok: false,
      response: errorPage(
        403,
        "ဤချိတ်ဆက်မှုကို ခွင့်ပြုရန် ဆက်တင် စီမံခွင့် (settings.manage) လိုအပ်ပါသည်။ ဆိုင်ပိုင်ရှင်ကို တောင်းဆိုပါ။",
        "Approving an MCP connection needs the settings.manage permission. Ask the shop owner."
      ),
    };
  }
  return { ok: true, user };
}

const SCOPE_DESCRIPTIONS: Record<McpScope, { my: string; en: string }> = {
  read: { my: "ဆိုင်ဒေတာ ကြည့်ရှုရန်", en: "Read shop data" },
  write: { my: "ဒေတာ ထည့်သွင်း/ပြင်ဆင်ရန်", en: "Create and update data" },
  sale: { my: "အရောင်း ပြုလုပ်ရန်", en: "Record sales" },
  import: { my: "ဒေတာ သွင်းရန်", en: "Import data" },
  export: { my: "ဒေတာ ထုတ်ယူရန်", en: "Export data" },
  admin: {
    my: "အပြည့်အဝ စီမံရန် (scope အားလုံး ပါဝင်သည်)",
    en: "Full access (includes every scope)",
  },
};

export async function GET(req: Request) {
  const params = paramsFrom(new URL(req.url).searchParams);
  const validation = await validate(req, params);
  if (!validation.ok) return validation.response;
  const session = await requireApprover(params);
  if (!session.ok) return session.response;
  const { user } = session;
  const { client, requestedScopes } = validation;

  const business = await prisma.business.findUnique({
    where: { id: user.businessId },
    select: { name: true },
  });

  // Requested scopes are offered pre-checked; when the client asked for none,
  // offer them all with only "read" checked (the default grant).
  const offered: { scope: McpScope; checked: boolean }[] =
    requestedScopes === null
      ? MCP_SCOPES.map((scope) => ({ scope, checked: scope === "read" }))
      : (requestedScopes.length ? requestedScopes : ["read" as McpScope]).map(
          (scope) => ({ scope, checked: true })
        );

  const hidden: [string, string | null][] = [
    ["client_id", params.clientId],
    ["redirect_uri", params.redirectUri],
    ["response_type", params.responseType],
    ["scope", params.scope],
    ["state", params.state],
    ["code_challenge", params.codeChallenge],
    ["code_challenge_method", params.codeChallengeMethod],
    ["resource", params.resource],
    ["scopes_submitted", "1"],
  ];
  const hiddenHtml = hidden
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`
    )
    .join("\n      ");

  const scopeHtml = offered
    .map(({ scope, checked }) => {
      const desc = SCOPE_DESCRIPTIONS[scope];
      return `<label class="scope">
        <input type="checkbox" name="scopes" value="${escapeHtml(scope)}"${checked ? " checked" : ""}>
        <span><strong>${escapeHtml(scope)}</strong> — ${escapeHtml(desc.my)} / ${escapeHtml(desc.en)}</span>
      </label>`;
    })
    .join("\n      ");

  return htmlPage(
    200,
    "ချိတ်ဆက်ခွင့် တောင်းခံခြင်း / Authorize access — Mahar POS",
    `<h1>ချိတ်ဆက်ခွင့် တောင်းခံခြင်း / Authorize access</h1>
     <p><strong>${escapeHtml(client.name)}</strong> က သင့်ဆိုင်
        <strong>${escapeHtml(business?.name ?? "")}</strong> ၏ ဒေတာကို MCP မှတဆင့်
        သုံးခွင့် တောင်းနေပါတယ်။</p>
     <p class="muted"><strong>${escapeHtml(client.name)}</strong> is asking to access
        <strong>${escapeHtml(business?.name ?? "")}</strong> over MCP, signed in as
        ${escapeHtml(user.name)} (${escapeHtml(user.username)}).</p>
     <form method="post" action="/oauth/authorize">
      ${hiddenHtml}
      <fieldset>
        <legend>ခွင့်ပြုမည့် scope များ / Scopes to allow</legend>
      ${scopeHtml}
      </fieldset>
      <p class="muted">ခွင့်ပြုလိုက်ပါက access token သည် ၁ နာရီ သက်တမ်းရှိပြီး
        refresh token ဖြင့် အသစ်ပြန်ထုတ်နိုင်သည်။ မသေချာပါက ငြင်းပယ်ပါ။<br>
        Approving issues a 1-hour access token, renewable with a refresh token.
        If you do not recognise this request, deny it.</p>
      <div class="actions">
        <button type="submit" name="decision" value="deny" class="deny">ငြင်းပယ်မည် / Deny</button>
        <button type="submit" name="decision" value="approve" class="approve">ခွင့်ပြုမည် / Approve</button>
      </div>
     </form>`
  );
}

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!form) {
    return errorPage(400, "တောင်းဆိုချက် မမှန်ကန်ပါ။", "Malformed form submission.");
  }
  const get = (name: string): string | null => {
    const value = form.get(name);
    return typeof value === "string" ? value : null;
  };
  const params = paramsFrom({ get });

  const validation = await validate(req, params);
  if (!validation.ok) return validation.response;
  const session = await requireApprover(params);
  if (!session.ok) return session.response;
  const { user } = session;
  const { client, requestedScopes } = validation;

  const decision = (get("decision") ?? get("action") ?? "approve").toLowerCase();
  if (decision === "deny" || decision === "reject" || decision === "cancel") {
    const url = new URL(params.redirectUri as string);
    url.searchParams.set("error", "access_denied");
    url.searchParams.set("error_description", "The user denied the request");
    if (params.state) url.searchParams.set("state", params.state);
    return redirect(url.toString(), 303);
  }
  if (decision !== "approve") {
    return errorPage(400, "တောင်းဆိုချက် မမှန်ကန်ပါ။", "Unknown decision.");
  }

  // Selected scopes must stay inside what was requested (or any MCP scope when
  // the client omitted scope). A POST without our consent form's marker falls
  // back to the requested scopes, or "read" when none were requested.
  const allowed: readonly McpScope[] = requestedScopes ?? MCP_SCOPES;
  let selected: McpScope[];
  if (get("scopes_submitted") === "1") {
    const chosen = form
      .getAll("scopes")
      .filter((v): v is string => typeof v === "string");
    const parsed = parseOAuthScopes(chosen.join(" "));
    if (parsed === null || !parsed.every((s) => allowed.includes(s))) {
      return redirectError(params, "invalid_scope", "Selected scopes exceed the requested scopes");
    }
    if (parsed.length === 0) {
      return errorPage(
        400,
        "အနည်းဆုံး scope တစ်ခု ရွေးချယ်ပါ။",
        "Choose at least one scope, or deny the request."
      );
    }
    selected = parsed;
  } else {
    selected =
      requestedScopes && requestedScopes.length ? requestedScopes : ["read"];
  }

  const branchIds = user.allBranches ? [] : user.branchIds;
  const code = generateOAuthCode();
  const row = await prisma.mcpOAuthCode.create({
    data: {
      codeHash: hashOAuthValue(code),
      clientId: client.clientId,
      businessId: user.businessId,
      userId: user.id,
      scopes: selected,
      branchIds,
      redirectUri: params.redirectUri as string,
      codeChallenge: params.codeChallenge as string,
      expiresAt: new Date(Date.now() + OAUTH_CODE_TTL_SECONDS * 1000),
    },
  });
  await audit(prisma, {
    businessId: user.businessId,
    userId: user.id,
    action: "CREATE",
    module: "mcp",
    resourceType: "McpOAuthGrant",
    resourceId: row.id,
    after: {
      clientId: client.clientId,
      clientName: client.name,
      scopes: selected,
      branchIds,
    },
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    userAgent: requestUserAgent(req.headers),
  });

  const url = new URL(params.redirectUri as string);
  url.searchParams.set("code", code);
  if (params.state) url.searchParams.set("state", params.state);
  return redirect(url.toString(), 303);
}
