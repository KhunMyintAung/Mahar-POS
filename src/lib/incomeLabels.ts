/** Other income is money typed on Income & Expense. Till sales are not in it. */
export function otherIncomeLabel(when: "today" | "day" | "all"): string {
  if (when === "all") return "Other income";
  if (when === "today") return "Other income today";
  return "Other income";
}

export function otherExpenseLabel(when: "today" | "day" | "all"): string {
  if (when === "all") return "Other expense";
  if (when === "today") return "Other expense today";
  return "Other expense";
}
