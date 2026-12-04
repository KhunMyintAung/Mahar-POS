-- Which kind of top-up a sale was. Left empty on rows already stored.
ALTER TABLE "BillerTxn" ADD COLUMN "channel" TEXT;
