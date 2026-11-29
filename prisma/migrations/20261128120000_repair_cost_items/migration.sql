-- Repair jobs keep every cost line, not only the latest total.
ALTER TABLE "RepairJob" ADD COLUMN "costItems" JSONB NOT NULL DEFAULT '[]';
