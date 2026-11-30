-- The schema gained MoneyService.feeWalletId (which wallet the shop's fee went into) without
-- a migration. Nullable and additive: older records keep NULL, meaning the fee went into
-- cashWalletId. IF NOT EXISTS keeps it safe where the column was already added by hand.
ALTER TABLE "MoneyService" ADD COLUMN IF NOT EXISTS "feeWalletId" TEXT;
