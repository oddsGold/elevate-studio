-- AlterTable
ALTER TABLE "user" ADD COLUMN     "adminRoleId" TEXT;

-- CreateTable
CREATE TABLE "admin_role" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_role_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_role_name_key" ON "admin_role"("name");

-- CreateIndex
CREATE INDEX "user_adminRoleId_idx" ON "user"("adminRoleId");

-- AddForeignKey
ALTER TABLE "user" ADD CONSTRAINT "user_adminRoleId_fkey" FOREIGN KEY ("adminRoleId") REFERENCES "admin_role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "admin_role" ("id", "name", "description", "builtIn", "updatedAt")
VALUES ('owner', 'Owner', 'Every permission, including roles and admins.', true, CURRENT_TIMESTAMP);

UPDATE "user" SET "adminRoleId" = 'owner' WHERE "role" = 'ADMIN';
