-- Sales tax snapshot on each sale: amount inside total, percent, printed name,
-- and EXCLUSIVE (added on top) or INCLUSIVE (already in the prices).
-- Existing sales took no tax, so they keep the zero/null defaults.
ALTER TABLE "Sale" ADD COLUMN "taxAmount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN "taxRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "taxName" TEXT,
ADD COLUMN "taxMode" TEXT;
