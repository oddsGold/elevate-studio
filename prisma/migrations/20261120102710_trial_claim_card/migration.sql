-- AlterTable
ALTER TABLE "trial_claim" ADD COLUMN     "cardFingerprint" TEXT,
ADD COLUMN     "deniedAt" TIMESTAMP(3),
ADD COLUMN     "whopMemberId" TEXT;

-- CreateIndex
CREATE INDEX "trial_claim_whopMemberId_idx" ON "trial_claim"("whopMemberId");

-- CreateIndex
CREATE INDEX "trial_claim_cardFingerprint_idx" ON "trial_claim"("cardFingerprint");
