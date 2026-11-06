-- AlterEnum
BEGIN;
CREATE TYPE "UsageKind_new" AS ENUM ('CHAT', 'PIPELINE', 'TRANSCRIBE', 'AUTOMASK', 'PROXY', 'PREVIEW');
ALTER TABLE "usage_hold" ALTER COLUMN "kind" TYPE "UsageKind_new" USING ("kind"::text::"UsageKind_new");
ALTER TABLE "usage_entry" ALTER COLUMN "kind" TYPE "UsageKind_new" USING ("kind"::text::"UsageKind_new");
ALTER TYPE "UsageKind" RENAME TO "UsageKind_old";
ALTER TYPE "UsageKind_new" RENAME TO "UsageKind";
DROP TYPE "public"."UsageKind_old";
COMMIT;

-- AlterTable
ALTER TABLE "usage_entry" ADD COLUMN     "costMicroUsd" BIGINT;

-- AlterCheckConstraint
ALTER TABLE "usage_entry" DROP CONSTRAINT "usage_entry_debit_check";
ALTER TABLE "usage_entry" ADD CONSTRAINT "usage_entry_debit_check" CHECK ("type" <> 'DEBIT' OR ("amountMicroUsd" >= 0 AND "kind" IS NOT NULL AND "costMicroUsd" IS NOT NULL AND "costMicroUsd" >= 0));
