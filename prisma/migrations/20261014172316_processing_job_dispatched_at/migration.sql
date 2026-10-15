-- AlterTable
ALTER TABLE "processing_job" ADD COLUMN     "dispatchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "processing_job_status_dispatchedAt_idx" ON "processing_job"("status", "dispatchedAt");
