-- AlterTable
ALTER TABLE "asset" ADD COLUMN     "audioProxyKey" TEXT,
ADD COLUMN     "derivedSizeBytes" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "proxyKey" TEXT,
ADD COLUMN     "thumbKey" TEXT,
ADD COLUMN     "waveformKey" TEXT;
