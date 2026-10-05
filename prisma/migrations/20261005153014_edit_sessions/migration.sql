-- CreateTable
CREATE TABLE "edit_session" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edit_session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "edit_session_projectId_lastSeenAt_idx" ON "edit_session"("projectId", "lastSeenAt");

-- CreateIndex
CREATE INDEX "edit_session_userId_idx" ON "edit_session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "edit_session_projectId_clientId_key" ON "edit_session"("projectId", "clientId");

-- AddForeignKey
ALTER TABLE "edit_session" ADD CONSTRAINT "edit_session_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_session" ADD CONSTRAINT "edit_session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
