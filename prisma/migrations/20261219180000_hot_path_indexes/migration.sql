-- Indexes for the hot reads: the dashboard's day sums over the wallet ledger,
-- the till's in-stock serials, sale/purchase lines joined to their headers,
-- each item's latest purchase price, the catalogue newest-first, and credit /
-- payable payments (which had no index at all, so every join scanned).
CREATE INDEX "WalletLedgerEntry_businessId_createdAt_idx" ON "WalletLedgerEntry"("businessId", "createdAt");
CREATE INDEX "ReceivablePayment_receivableId_date_idx" ON "ReceivablePayment"("receivableId", "date");
CREATE INDEX "ReceivablePayment_date_idx" ON "ReceivablePayment"("date");
CREATE INDEX "PayablePayment_payableId_date_idx" ON "PayablePayment"("payableId", "date");
CREATE INDEX "PayablePayment_date_idx" ON "PayablePayment"("date");
CREATE INDEX "Item_businessId_createdAt_idx" ON "Item"("businessId", "createdAt");
CREATE INDEX "PurchaseLine_purchaseId_idx" ON "PurchaseLine"("purchaseId");
CREATE INDEX "PurchaseLine_itemId_idx" ON "PurchaseLine"("itemId");
CREATE INDEX "SaleLine_saleId_idx" ON "SaleLine"("saleId");
CREATE INDEX "SaleLine_itemId_idx" ON "SaleLine"("itemId");
CREATE INDEX "ItemSerial_businessId_status_branchId_idx" ON "ItemSerial"("businessId", "status", "branchId");
