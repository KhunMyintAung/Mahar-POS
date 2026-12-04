-- One item can name the phones it fits, carry a short sticker name, and own more than one barcode.
ALTER TABLE "Item" ADD COLUMN "labelName" TEXT;

CREATE TABLE "ItemBarcode" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "code" TEXT NOT NULL,

    CONSTRAINT "ItemBarcode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ItemModelTag" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "ItemModelTag_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ItemBarcode_businessId_code_key" ON "ItemBarcode"("businessId", "code");
-- "Ab" and "ab" are the same sticker. The Prisma unique above is case-sensitive.
CREATE UNIQUE INDEX "ItemBarcode_businessId_code_lower_key" ON "ItemBarcode"("businessId", lower("code"));
CREATE INDEX "ItemBarcode_itemId_idx" ON "ItemBarcode"("itemId");
CREATE INDEX "ItemModelTag_itemId_idx" ON "ItemModelTag"("itemId");
CREATE INDEX "ItemModelTag_businessId_name_idx" ON "ItemModelTag"("businessId", "name");

ALTER TABLE "ItemBarcode" ADD CONSTRAINT "ItemBarcode_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ItemModelTag" ADD CONSTRAINT "ItemModelTag_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
