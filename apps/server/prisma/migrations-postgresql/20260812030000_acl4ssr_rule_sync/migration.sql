ALTER TABLE "RuleSet"
  ADD COLUMN "syncProvider" TEXT,
  ADD COLUMN "syncSources" JSONB,
  ADD COLUMN "lastSyncedAt" TIMESTAMP(3),
  ADD COLUMN "lastSyncError" TEXT;

CREATE INDEX "RuleSet_syncProvider_idx" ON "RuleSet"("syncProvider");
