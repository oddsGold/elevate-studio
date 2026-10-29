-- AlterEnum
ALTER TYPE "ProcessingJobType" ADD VALUE 'PROXY_RANGE';

-- AlterTable
ALTER TABLE "processing_job" ADD COLUMN     "proxyRangeId" TEXT;

-- CreateTable
CREATE TABLE "asset_proxy_range" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "highKey" TEXT,
    "mediumKey" TEXT,
    "lowKey" TEXT,
    "sizeBytes" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_proxy_range_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_proxy_range_assetId_idx" ON "asset_proxy_range"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "processing_job_proxyRangeId_key" ON "processing_job"("proxyRangeId");

-- AddForeignKey
ALTER TABLE "processing_job" ADD CONSTRAINT "processing_job_proxyRangeId_fkey" FOREIGN KEY ("proxyRangeId") REFERENCES "asset_proxy_range"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_proxy_range" ADD CONSTRAINT "asset_proxy_range_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

