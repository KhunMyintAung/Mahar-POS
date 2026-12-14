ALTER TABLE "Pawn"
    ADD COLUMN "earlyRateBps" INTEGER NOT NULL DEFAULT 500,
    ADD COLUMN "monthlyRateBps" INTEGER NOT NULL DEFAULT 1000,
    ADD COLUMN "earlyDays" INTEGER NOT NULL DEFAULT 15,
    ADD COLUMN "termDays" INTEGER,
    ADD COLUMN "advanceLimitBps" INTEGER,
    ADD COLUMN "termsNote" TEXT NOT NULL DEFAULT '',
    DROP CONSTRAINT "Pawn_advance_check";

ALTER TABLE "Pawn" ADD CONSTRAINT "Pawn_advance_check" CHECK (
    "principal" > 0 AND CASE
        WHEN "advanceLimitBps" IS NULL THEN "principal"::numeric * 3 <= "marketValue"::numeric * 2
        ELSE "advanceLimitBps" BETWEEN 1 AND 10000 AND "principal"::numeric * 10000 <= "marketValue"::numeric * "advanceLimitBps"
    END
);
