-- CreateEnum
CREATE TYPE "AdminActorKind" AS ENUM ('ADMIN', 'SCRIPT');

-- CreateTable
CREATE TABLE "admin_audit_entry" (
    "id" TEXT NOT NULL,
    "actorKind" "AdminActorKind" NOT NULL,
    "actorId" TEXT,
    "actorEmail" TEXT,
    "actorName" TEXT NOT NULL DEFAULT '',
    "actorRole" TEXT,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "targetLabel" TEXT,
    "reason" TEXT,
    "details" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_audit_entry_createdAt_idx" ON "admin_audit_entry"("createdAt");

-- CreateIndex
CREATE INDEX "admin_audit_entry_actorId_createdAt_idx" ON "admin_audit_entry"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "admin_audit_entry_action_createdAt_idx" ON "admin_audit_entry"("action", "createdAt");

-- CreateIndex
CREATE INDEX "admin_audit_entry_targetType_targetId_createdAt_idx" ON "admin_audit_entry"("targetType", "targetId", "createdAt");

CREATE FUNCTION "admin_audit_entry_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_entry is append-only';
END;
$$;

CREATE TRIGGER "admin_audit_entry_append_only"
BEFORE UPDATE OR DELETE ON "admin_audit_entry"
FOR EACH ROW EXECUTE FUNCTION "admin_audit_entry_append_only"();
