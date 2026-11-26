-- AlterTable
ALTER TABLE "subscription" ADD COLUMN     "pendingAttemptAt" TIMESTAMP(3),
ADD COLUMN     "pendingPaymentId" TEXT;
