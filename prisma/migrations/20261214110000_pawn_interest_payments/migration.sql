ALTER TABLE "Pawn"
    ADD COLUMN "periodInterestPaid" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN "interestCredit" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "PawnInterestCreditApplication" (
    "id" TEXT NOT NULL,
    "pawnId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    CONSTRAINT "PawnInterestCreditApplication_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PawnInterestCreditApplication_pawnId_fkey"
        FOREIGN KEY ("pawnId") REFERENCES "Pawn"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "PawnInterestCreditApplication_date_pawnId_idx"
    ON "PawnInterestCreditApplication"("date", "pawnId");
