-- CreateEnum
CREATE TYPE "SystemSwitchKey" AS ENUM ('SIGNUP_CLOSED', 'UPLOADS_PAUSED', 'PROCESSING_PAUSED', 'MAINTENANCE');

-- CreateTable
CREATE TABLE "system_switch" (
    "key" "SystemSwitchKey" NOT NULL,
    "onAt" TIMESTAMP(3),
    "offAt" TIMESTAMP(3),
    "note" TEXT,
    "changedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_switch_pkey" PRIMARY KEY ("key")
);
