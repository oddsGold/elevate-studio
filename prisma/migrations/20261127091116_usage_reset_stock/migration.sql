-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UsageResetStatus" ADD VALUE 'PAID';
ALTER TYPE "UsageResetStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "usage_reset" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "paidAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "usage_reset_status_expiresAt_idx" ON "usage_reset"("status", "expiresAt");
