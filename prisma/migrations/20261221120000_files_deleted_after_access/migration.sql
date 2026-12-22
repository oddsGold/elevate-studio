-- CreateEnum
CREATE TYPE "StorageDeletionReason" AS ENUM ('ACCESS_ENDED', 'OVER_QUOTA');

-- CreateTable
CREATE TABLE "email_log" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_deletion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" "StorageDeletionReason" NOT NULL,
    "projects" INTEGER NOT NULL,
    "bytes" BIGINT NOT NULL,
    "projectNames" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "storage_deletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_log_userId_type_refId_key" ON "email_log"("userId", "type", "refId");

-- CreateIndex
CREATE INDEX "storage_deletion_userId_createdAt_idx" ON "storage_deletion"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_deletion" ADD CONSTRAINT "storage_deletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
