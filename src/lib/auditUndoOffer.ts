/** Whether a shop owner may undo one audit entry, and the words shown when they may not.
 *  Decided from the entry itself. The undo still checks the live records before it changes anything. */

export interface UndoOffer {
  can: boolean;
  /** Empty when it can be undone. Otherwise the sentence shown instead of an Undo button. */
  why: string;
}

const REVERSALS = new Set(["REVERSE", "CANCEL", "VOID"]);
const SIGN_IN = new Set(["LOGIN", "LOGIN_FAILED", "LOGOUT", "REGISTER"]);

export function undoOffer(log: { action: string; module: string; resourceType?: string | null }): UndoOffer {
  const type = log.resourceType ?? "";
  const action = log.action;
  if (action === "UNDO") return { can: false, why: "An undo is kept in the log and is not undone again." };
  if (SIGN_IN.has(action)) return { can: false, why: "Signing in or out cannot be undone." };
  if (REVERSALS.has(action)) return { can: false, why: "This entry already reversed something, so it is not undone again." };
  if (action === "COMPLETE" && type === "StockCount") return { can: true, why: "" };
  if (action === "CREATE" && type === "StockCount") return { can: true, why: "" };
  if (action === "IMPORT" && log.module === "item" && type === "Item") return { can: true, why: "" };
  if (action === "IMPORT" && log.module === "pawn" && type === "PawnStockTransfer") return { can: true, why: "" };
  if (action === "IMPORT") return { can: false, why: "This import did not keep which records it changed, so it cannot be undone." };
  if (action === "CREATE" && ["Sale", "Purchase", "IncomeExpense", "Receivable", "Payable", "ReceivablePayment", "PayablePayment", "WalletTransfer", "Item"].includes(type)) {
    return { can: true, why: "" };
  }
  if (action === "ADJUST" && log.module === "stock" && type === "Item") return { can: true, why: "" };
  if (action === "ADJUST" && log.module === "wallet" && type === "Wallet") return { can: true, why: "" };
  if (action === "DELETE" && type === "Item") return { can: true, why: "" };
  if (action === "UPDATE" && type === "Item") return { can: true, why: "" };
  if (log.module === "repair" || type.startsWith("Repair")) return { can: false, why: "A repair is changed on the repair job, not undone from the log." };
  if (log.module === "daily_close") return { can: false, why: "A closed day is reopened from Daily close, not from the log." };
  if (log.module === "settings" || log.module === "users" || log.module === "auth" || type === "User" || type === "Role") {
    return { can: false, why: "Account and settings changes are not undone from the log." };
  }
  if (log.module === "biller") return { can: false, why: "A top-up or float entry is voided on the biller page, not from the log." };
  if (log.module === "staff") return { can: false, why: "Staff pay is corrected on the staff page, not undone from the log." };
  return { can: false, why: "This action cannot be undone." };
}
