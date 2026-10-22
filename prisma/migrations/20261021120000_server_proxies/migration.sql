-- AlterEnum
ALTER TYPE "ProcessingJobStatus" ADD VALUE 'DEFERRED';

-- AlterTable
ALTER TABLE "asset" ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "height" INTEGER,
ADD COLUMN     "proxyHighKey" TEXT,
ADD COLUMN     "proxyLowKey" TEXT,
ADD COLUMN     "proxyMediumKey" TEXT,
ADD COLUMN     "width" INTEGER;

-- AlterTable
ALTER TABLE "processing_job" ADD COLUMN     "full" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "heartbeatAt" TIMESTAMP(3),
ADD COLUMN     "runpodJobId" TEXT;
