export const PAWN_TRANSACTION_LABELS = {
  PAY_INTEREST: "Interest payment",
  RENEW_PAID: "Pawn renewal",
  RENEW_UNPAID: "Pawn renewal",
  REDEEM: "Pawn redemption",
  FORFEIT: "Pawn forfeiture",
  TOP_UP: "Pawn top-up",
} as const;

export type PawnTransactionAction = keyof typeof PAWN_TRANSACTION_LABELS;

export interface PawnTransaction {
  id: string;
  action: PawnTransactionAction;
  createdAt: string;
  received: string;
  interest: string;
  prepaid: string;
  prepaidApplied: string;
  principal: string;
  refund: string;
  remainingInterest: string | null;
  prepaidBalance: string | null;
  deadline: string | null;
  walletId: string | null;
  walletName: string | null;
  interestDiscount: string;
  note: string | null;
}

export interface PawnReceiptItem {
  txnNo: string;
  customerName: string;
  itemName: string;
  currency: string;
}

export interface PawnTransactionPage {
  pawn: PawnReceiptItem & { branchName: string };
  rows: PawnTransaction[];
  total: number;
  page: number;
  pageSize: number;
}
