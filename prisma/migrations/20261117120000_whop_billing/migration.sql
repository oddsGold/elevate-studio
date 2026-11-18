-- CreateEnum
CREATE TYPE "BillingProvider" AS ENUM ('WHOP');

-- CreateEnum
CREATE TYPE "UsageResetStatus" AS ENUM ('PENDING', 'APPLIED', 'FAILED');

-- AlterEnum
CREATE TYPE "SubscriptionStatus_new" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED');
ALTER TABLE "subscription" ALTER COLUMN "status" TYPE "SubscriptionStatus_new" USING (
  CASE "status"::text
    WHEN 'INCOMPLETE' THEN 'EXPIRED'
    WHEN 'INCOMPLETE_EXPIRED' THEN 'EXPIRED'
    ELSE "status"::text
  END::"SubscriptionStatus_new"
);
ALTER TYPE "SubscriptionStatus" RENAME TO "SubscriptionStatus_old";
ALTER TYPE "SubscriptionStatus_new" RENAME TO "SubscriptionStatus";
DROP TYPE "SubscriptionStatus_old";

-- AlterTable
ALTER TABLE "subscription" RENAME COLUMN "stripeSubscriptionId" TO "providerSubscriptionId";
ALTER INDEX "subscription_stripeSubscriptionId_key" RENAME TO "subscription_providerSubscriptionId_key";
ALTER TABLE "subscription" ADD COLUMN     "pendingFrom" TIMESTAMP(3),
ADD COLUMN     "pendingInterval" "BillingInterval",
ADD COLUMN     "pendingPlanId" TEXT,
ADD COLUMN     "provider" "BillingProvider" NOT NULL DEFAULT 'WHOP';

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "whopMemberId" TEXT,
ADD COLUMN     "whopPaymentMethodId" TEXT,
ADD COLUMN     "whopUserId" TEXT;

-- CreateTable
CREATE TABLE "trial_claim" (
    "userId" TEXT NOT NULL,
    "provider" "BillingProvider" NOT NULL,
    "providerSubscriptionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_claim_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "webhook_event" (
    "id" TEXT NOT NULL,
    "provider" "BillingProvider" NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "webhook_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_reset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "periodId" TEXT,
    "planId" TEXT NOT NULL,
    "priceMicroUsd" BIGINT NOT NULL,
    "provider" "BillingProvider" NOT NULL,
    "providerPaymentId" TEXT NOT NULL,
    "status" "UsageResetStatus" NOT NULL DEFAULT 'PENDING',
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "usage_reset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usage_reset_providerPaymentId_key" ON "usage_reset"("providerPaymentId");

-- CreateIndex
CREATE INDEX "usage_reset_userId_createdAt_idx" ON "usage_reset"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "user_whopUserId_key" ON "user"("whopUserId");

-- CreateIndex
CREATE UNIQUE INDEX "user_whopMemberId_key" ON "user"("whopMemberId");

-- AddForeignKey
ALTER TABLE "trial_claim" ADD CONSTRAINT "trial_claim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_reset" ADD CONSTRAINT "usage_reset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_reset" ADD CONSTRAINT "usage_reset_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "usage_period"("id") ON DELETE SET NULL ON UPDATE CASCADE;
