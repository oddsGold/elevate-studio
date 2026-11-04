-- CreateEnum
CREATE TYPE "UsageKind" AS ENUM ('CHAT', 'PIPELINE', 'TRANSCRIBE', 'AUTOMASK', 'PROCESSING');

-- CreateEnum
CREATE TYPE "UsageHoldStatus" AS ENUM ('RESERVED', 'SETTLED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "UsageEntryType" AS ENUM ('DEBIT', 'RESET', 'ADJUSTMENT');

-- CreateTable
CREATE TABLE "usage_hold" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "projectId" TEXT,
    "jobId" TEXT,
    "kind" "UsageKind" NOT NULL,
    "amountMicroUsd" BIGINT NOT NULL,
    "status" "UsageHoldStatus" NOT NULL DEFAULT 'RESERVED',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "usage_hold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_entry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "holdId" TEXT,
    "projectId" TEXT,
    "jobId" TEXT,
    "type" "UsageEntryType" NOT NULL,
    "kind" "UsageKind",
    "amountMicroUsd" BIGINT NOT NULL,
    "usedAfterMicroUsd" BIGINT NOT NULL,
    "units" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "usage_hold_userId_status_expiresAt_idx" ON "usage_hold"("userId", "status", "expiresAt");

-- CreateIndex
CREATE INDEX "usage_hold_periodId_idx" ON "usage_hold"("periodId");

-- CreateIndex
CREATE INDEX "usage_hold_jobId_idx" ON "usage_hold"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "usage_entry_holdId_key" ON "usage_entry"("holdId");

-- CreateIndex
CREATE INDEX "usage_entry_userId_createdAt_idx" ON "usage_entry"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "usage_entry_periodId_idx" ON "usage_entry"("periodId");

-- AddForeignKey
ALTER TABLE "usage_hold" ADD CONSTRAINT "usage_hold_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_hold" ADD CONSTRAINT "usage_hold_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "usage_period"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_entry" ADD CONSTRAINT "usage_entry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_entry" ADD CONSTRAINT "usage_entry_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "usage_period"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_entry" ADD CONSTRAINT "usage_entry_holdId_fkey" FOREIGN KEY ("holdId") REFERENCES "usage_hold"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- AddCheckConstraint
ALTER TABLE "usage_hold" ADD CONSTRAINT "usage_hold_amount_check" CHECK ("amountMicroUsd" >= 0);

-- AddCheckConstraint
ALTER TABLE "usage_entry" ADD CONSTRAINT "usage_entry_debit_check" CHECK ("type" <> 'DEBIT' OR ("amountMicroUsd" >= 0 AND "kind" IS NOT NULL));

-- AddCheckConstraint
ALTER TABLE "usage_entry" ADD CONSTRAINT "usage_entry_used_after_check" CHECK ("usedAfterMicroUsd" >= 0);

-- CreateFunction
CREATE FUNCTION "usage_entry_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'usage_entry is append-only';
END;
$$ LANGUAGE plpgsql;

-- CreateTrigger
CREATE TRIGGER "usage_entry_append_only"
BEFORE UPDATE OR DELETE ON "usage_entry"
FOR EACH ROW EXECUTE FUNCTION "usage_entry_append_only"();
