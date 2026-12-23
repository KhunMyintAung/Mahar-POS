ALTER TABLE "Staff" ADD COLUMN "leaveDaysPerYear" INTEGER NOT NULL DEFAULT 12;
ALTER TABLE "Staff" ADD COLUMN "leaveDaysPerMonth" INTEGER NOT NULL DEFAULT 1;
CREATE TABLE "StaffLeaveRequest" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffLeaveRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffLeaveRequest_businessId_status_idx" ON "StaffLeaveRequest"("businessId", "status");
CREATE INDEX "StaffLeaveRequest_businessId_staffId_idx" ON "StaffLeaveRequest"("businessId", "staffId");
