-- AlterTable
ALTER TABLE "session" ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT;

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "lastSignInAt" TIMESTAMP(3);
