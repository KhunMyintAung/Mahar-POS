-- CreateTable
CREATE TABLE "Pawn" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "txnNo" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT,
    "itemName" TEXT NOT NULL,
    "serial" TEXT,
    "condition" TEXT NOT NULL,
    "marketValue" BIGINT NOT NULL,
    "principal" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "payoutWalletId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "dueDate" TEXT NOT NULL,
    "graceUntil" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "closedDate" TEXT,
    "interestPaid" BIGINT,
    "receiveWalletId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pawn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Pawn_advance_check" CHECK ("principal" > 0 AND "principal"::numeric * 3 <= "marketValue"::numeric * 2),
    CONSTRAINT "Pawn_status_check" CHECK ("status" IN ('ACTIVE', 'REDEEMED', 'FORFEITED'))
);

-- CreateIndex
CREATE INDEX "Pawn_businessId_branchId_status_createdAt_idx" ON "Pawn"("businessId", "branchId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Pawn_businessId_txnNo_key" ON "Pawn"("businessId", "txnNo");

-- A phone already held as collateral cannot be accepted a second time.
CREATE UNIQUE INDEX "Pawn_active_serial_key" ON "Pawn"("businessId", "serial")
WHERE "serial" IS NOT NULL AND "status" = 'ACTIVE';

-- AddForeignKey
ALTER TABLE "Pawn" ADD CONSTRAINT "Pawn_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pawn" ADD CONSTRAINT "Pawn_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
