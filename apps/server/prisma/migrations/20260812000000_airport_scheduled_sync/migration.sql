ALTER TABLE "Airport" ADD COLUMN "syncIntervalMinutes" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "Airport_deletedAt_syncIntervalMinutes_idx" ON "Airport"("deletedAt", "syncIntervalMinutes");
