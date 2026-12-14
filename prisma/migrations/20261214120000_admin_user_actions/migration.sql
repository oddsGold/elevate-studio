-- CreateTable
CREATE TABLE "admin_user_note" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorEmail" TEXT,
    "authorName" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_user_note_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_user_note_userId_createdAt_idx" ON "admin_user_note"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "admin_user_note" ADD CONSTRAINT "admin_user_note_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE FUNCTION "admin_user_note_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'admin_user_note is append-only';
END;
$$;

CREATE TRIGGER "admin_user_note_append_only"
BEFORE UPDATE OR DELETE ON "admin_user_note"
FOR EACH ROW EXECUTE FUNCTION "admin_user_note_append_only"();
