-- AlterEnum
BEGIN;
CREATE TYPE "AssetKind_new" AS ENUM ('VIDEO', 'AUDIO', 'IMAGE');
ALTER TABLE "asset" ALTER COLUMN "kind" TYPE "AssetKind_new" USING ("kind"::text::"AssetKind_new");
ALTER TYPE "AssetKind" RENAME TO "AssetKind_old";
ALTER TYPE "AssetKind_new" RENAME TO "AssetKind";
DROP TYPE "public"."AssetKind_old";
COMMIT;

