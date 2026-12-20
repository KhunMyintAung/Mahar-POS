-- Supplier report side: SALE (goods to sell) or SERVICE (repair parts).
-- Null = not set yet; purchases from such a supplier ask Sale or Service.
ALTER TABLE "Contact" ADD COLUMN "supplierType" TEXT;
