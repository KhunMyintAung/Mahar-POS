import { withAuth, ApiError } from "@/lib/api";

// History is read-only: undoing a saved record from the history/audit list
// rewrites stock, wallet and reports for days already reported, so this
// endpoint no longer reverses anything.
export const POST = withAuth("purchase.cancel", async () => {
  throw new ApiError(403, "History cannot be undone. A saved record stays as it is so reports do not change.");
});
