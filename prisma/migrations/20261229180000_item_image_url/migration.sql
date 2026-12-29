-- External item photos: link only, no bytes in the database.
ALTER TABLE "ItemImage" ADD COLUMN "url" TEXT;
ALTER TABLE "ItemImage" ALTER COLUMN "mime" DROP NOT NULL;
ALTER TABLE "ItemImage" ALTER COLUMN "data" DROP NOT NULL;
