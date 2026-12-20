import { ZodError } from "zod";
import {
  McpToolError,
  redactSecrets,
  safeErrorDetail,
  type McpErrorCode,
  type McpToolErrorOptions,
} from "./types";

export { MCP_ERROR_CODES, type McpErrorCode, type McpToolErrorOptions } from "./types";

/** Structured MCP errors. Every tool failure (isError result) and every
 *  JSON-RPC protocol error from this server carries:
 *
 *    structuredContent.error / error.data.error =
 *      { code, message, field?, retryable, requestId, details? }
 *
 *  `code` is one of MCP_ERROR_CODES, `field` names the offending argument
 *  when there is one, `retryable` says whether repeating the same call later
 *  may succeed, and `requestId` correlates with the x-request-id response
 *  header / server logs. Tool authors: throw
 *  `mcpToolError("NOT_FOUND", "Item not found", { field: "itemId" })`
 *  instead of a bare McpToolError to pin the code; bare messages are
 *  classified by classifyMcpError as a fallback. */

export interface McpStructuredError {
  code: McpErrorCode;
  message: string;
  field?: string;
  retryable: boolean;
  requestId: string;
  details?: Record<string, unknown>;
}

/** Build a tool error with a pinned structured code. Throw the result. */
export function mcpToolError(
  code: McpErrorCode,
  message: string,
  options?: Omit<McpToolErrorOptions, "code">
): McpToolError {
  return new McpToolError(message, { ...options, code });
}

const RETRYABLE_BY_CODE: Record<McpErrorCode, boolean> = {
  VALIDATION_ERROR: false,
  SCOPE_REQUIRED: false,
  CONFIRMATION_REQUIRED: false,
  NOT_FOUND: false,
  CONFLICT: false,
  FORBIDDEN: false,
  BRANCH_NOT_ALLOWED: false,
  AUTHENTICATION_REQUIRED: false,
  RATE_LIMITED: true,
  UNKNOWN_TOOL: false,
  INVALID_REQUEST: false,
  METHOD_NOT_FOUND: false,
  // Unknown failures are not marked retryable: a write may have partly
  // landed, so the caller should check state (or reuse its clientRef)
  // rather than blindly repeat.
  INTERNAL_ERROR: false,
};

export function isRetryableCode(code: McpErrorCode): boolean {
  return RETRYABLE_BY_CODE[code];
}

/** Assemble the structured error object, redacting secrets from the message. */
export function structuredError(
  code: McpErrorCode,
  message: string,
  requestId: string,
  options?: { field?: string; retryable?: boolean; details?: Record<string, unknown> }
): McpStructuredError {
  const out: McpStructuredError = {
    code,
    message: redactSecrets(message),
    retryable: options?.retryable ?? isRetryableCode(code),
    requestId,
  };
  if (options?.field) out.field = options.field;
  if (options?.details && Object.keys(options.details).length) out.details = options.details;
  return out;
}

/** The MCP tool-result shape for a failure: human/model-readable text plus
 *  structuredContent.error. Other transports (bot API) should reuse this so
 *  every surface reports errors identically. */
export function toolErrorResult(error: McpStructuredError) {
  return {
    content: [{ type: "text", text: error.message }],
    structuredContent: { error },
    isError: true,
  };
}

function prismaCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^P\d{4}$/.test(code) ? code : null;
}

/** Classify a thrown value into a structured error. Explicit codes on
 *  McpToolError win; otherwise Prisma codes, then message heuristics for the
 *  many bare `new McpToolError("… not found")` throws in the tool registry. */
export function classifyMcpError(
  error: unknown,
  requestId: string,
  context?: { toolName?: string }
): McpStructuredError {
  if (error instanceof ZodError) return validationError(error, requestId, context?.toolName);

  if (error instanceof McpToolError) {
    const code = error.code ?? codeFromMessage(error.message);
    return structuredError(code, error.message, requestId, {
      field: error.field,
      retryable: error.retryable,
      details: error.details,
    });
  }

  const pCode = prismaCode(error);
  const detail = safeErrorDetail(error);
  const message = context?.toolName ? `${context.toolName} failed: ${detail}` : detail;
  if (pCode === "P2025") return structuredError("NOT_FOUND", message, requestId);
  if (pCode === "P2002" || pCode === "P2003") return structuredError("CONFLICT", message, requestId);
  return structuredError("INTERNAL_ERROR", message, requestId);
}

function codeFromMessage(message: string): McpErrorCode {
  const m = message.toLowerCase();
  if (/\brate limit|too many requests\b/.test(m)) return "RATE_LIMITED";
  if (/outside this token's allowed branches|outside the token's branch/.test(m)) {
    return "BRANCH_NOT_ALLOWED";
  }
  if (/does not have the .* scope|scope.*required|missing.*scope/.test(m)) return "SCOPE_REQUIRED";
  if (/confirm/.test(m) && /destructive|confirm.*true|required/.test(m)) {
    return "CONFIRMATION_REQUIRED";
  }
  if (/not found|does not exist|no such|unknown (item|customer|sale|repair|wallet|branch|supplier)/.test(m)) {
    return "NOT_FOUND";
  }
  if (/already (exists|used|paid|collected|cancelled|delivered|recorded)|duplicate|conflict|insufficient (stock|balance|funds)|not enough (stock|balance)/.test(m)) {
    return "CONFLICT";
  }
  if (/not allowed|forbidden|permission|does not belong to (the|this) business|belongs to a different branch|outside this token/.test(m)) {
    return "FORBIDDEN";
  }
  if (/^invalid\b|is required|must be|must not|cannot be|too (large|long|small)|from must not be after to|unrecognized|expected/.test(m)) {
    return "VALIDATION_ERROR";
  }
  // A clean tool-authored message with no recognizable shape: it is the
  // caller's input or state that needs changing, not a server fault.
  return "VALIDATION_ERROR";
}

/** Zod argument failure: field = first issue's path, details.issues = all. */
export function validationError(
  error: ZodError,
  requestId: string,
  toolName?: string
): McpStructuredError {
  const issues = error.issues.map((i) => ({
    field: i.path.join(".") || "(arguments)",
    message: i.message,
  }));
  const summary = issues.map((i) => `${i.field}: ${i.message}`).join("; ");
  return structuredError(
    "VALIDATION_ERROR",
    toolName ? `Invalid arguments for ${toolName}: ${summary}` : `Invalid arguments: ${summary}`,
    requestId,
    {
      field: issues[0] && issues[0].field !== "(arguments)" ? issues[0].field : undefined,
      details: { issues },
    }
  );
}

/** The scope-denied error: names what would have been accepted so the caller
 *  (or the shop owner minting a new token) can fix the grant. */
export function scopeRequiredError(args: {
  toolName: string;
  requiredScope: string;
  fineScope?: string | null;
  currentScopes: readonly string[];
  requestId: string;
}): McpStructuredError {
  const acceptedScopes = [args.requiredScope, ...(args.fineScope ? [args.fineScope] : [])];
  const accepted =
    args.fineScope && args.fineScope !== args.requiredScope
      ? `"${args.requiredScope}" scope (or "${args.fineScope}")`
      : `"${args.requiredScope}" scope`;
  return structuredError(
    "SCOPE_REQUIRED",
    `This token does not have the ${accepted}, which ${args.toolName} needs. ` +
      `Its scopes are: ${args.currentScopes.join(", ") || "(none)"}. Ask the shop owner for a token with that scope.`,
    args.requestId,
    {
      details: {
        tool: args.toolName,
        requiredScope: args.requiredScope,
        ...(args.fineScope ? { fineScope: args.fineScope } : {}),
        acceptedScopes,
        currentScopes: [...args.currentScopes],
      },
    }
  );
}

export function confirmationRequiredError(toolName: string, requestId: string): McpStructuredError {
  return structuredError(
    "CONFIRMATION_REQUIRED",
    `${toolName} is destructive. Explain to the user what will change, get their agreement, ` +
      `then call it again with "confirm": true.`,
    requestId,
    { field: "confirm", details: { tool: toolName } }
  );
}
