-- Paid badge mark: only shops that bought their plan carry the badge.
-- A plain admin extension cannot tell a direct KPay purchase from granted/free
-- time (the audit row holds only months/days), so the operator's confirmation
-- is stored on the shop. An approved ProPayment also badges a shop.
ALTER TABLE "Business" ADD COLUMN "paidBadge" BOOLEAN NOT NULL DEFAULT false;

-- Backfill the two shops the operator confirmed bought their plan by direct
-- KPay payment and were extended by hand (no approved ProPayment row, which is
-- why the real-payment-only badge fix removed every badge). Granted shops such
-- as One Mobile stay false and show no badge. Exact name match only; the admin
-- portal can flip the mark per shop afterwards.
UPDATE "Business" SET "paidBadge" = true
WHERE lower(btrim("name")) IN ('shwe li oo mobile', 'ok mobile');
