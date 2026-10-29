-- AlterTable
ALTER TABLE "asset_proxy_range" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "asset_proxy_range_deletedAt_idx" ON "asset_proxy_range"("deletedAt");
