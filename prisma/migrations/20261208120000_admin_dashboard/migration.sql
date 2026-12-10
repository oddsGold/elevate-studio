-- CreateTable
CREATE TABLE "user_activity_day" (
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "user_activity_day_pkey" PRIMARY KEY ("userId","day")
);

-- CreateTable
CREATE TABLE "daily_stat" (
    "day" DATE NOT NULL,
    "users" INTEGER NOT NULL,
    "storageBytes" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_stat_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE INDEX "user_activity_day_day_idx" ON "user_activity_day"("day");

-- AddForeignKey
ALTER TABLE "user_activity_day" ADD CONSTRAINT "user_activity_day_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
