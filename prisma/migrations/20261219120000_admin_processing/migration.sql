-- CreateIndex
CREATE INDEX "processing_job_status_finishedAt_idx" ON "processing_job"("status", "finishedAt");

-- CreateIndex
CREATE INDEX "processing_job_startedAt_idx" ON "processing_job"("startedAt");

UPDATE "admin_role"
SET "permissions" = array_append("permissions", 'processing.view'), "updatedAt" = CURRENT_TIMESTAMP
WHERE NOT "builtIn" AND NOT ('processing.view' = ANY("permissions"));
