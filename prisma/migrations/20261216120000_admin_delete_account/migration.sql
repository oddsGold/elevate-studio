-- DropForeignKey
ALTER TABLE "trial_claim" DROP CONSTRAINT "trial_claim_userId_fkey";

-- AlterTable
ALTER TABLE "trial_claim" DROP CONSTRAINT "trial_claim_pkey",
ADD COLUMN     "id" TEXT;

UPDATE "trial_claim" SET "id" = "userId";

ALTER TABLE "trial_claim" ALTER COLUMN "id" SET NOT NULL,
ALTER COLUMN "userId" DROP NOT NULL,
ADD CONSTRAINT "trial_claim_pkey" PRIMARY KEY ("id");

-- CreateTable
CREATE TABLE "deleted_processing_cost" (
    "day" DATE NOT NULL,
    "cloudflareMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "runpodMicroUsd" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deleted_processing_cost_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "storage_purge" (
    "prefix" TEXT NOT NULL,
    "runAfter" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "storage_purge_pkey" PRIMARY KEY ("prefix")
);

-- CreateIndex
CREATE INDEX "storage_purge_runAfter_idx" ON "storage_purge"("runAfter");

-- CreateIndex
CREATE UNIQUE INDEX "trial_claim_userId_key" ON "trial_claim"("userId");

-- AddForeignKey
ALTER TABLE "trial_claim" ADD CONSTRAINT "trial_claim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
