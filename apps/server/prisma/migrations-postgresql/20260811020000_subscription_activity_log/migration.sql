CREATE TYPE "SubscriptionActivityType" AS ENUM ('CREATED', 'UPDATED', 'ASSIGNED', 'STATUS_CHANGED');

CREATE TABLE "SubscriptionActivity" (
  "id" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "type" "SubscriptionActivityType" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionActivity_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SubscriptionActivity_subscriptionId_createdAt_idx" ON "SubscriptionActivity"("subscriptionId", "createdAt");
CREATE INDEX "SubscriptionActivity_createdAt_idx" ON "SubscriptionActivity"("createdAt");

ALTER TABLE "SubscriptionActivity"
  ADD CONSTRAINT "SubscriptionActivity_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "SubscriptionActivity" ("id", "subscriptionId", "type", "createdAt")
SELECT 'migration-created-' || "id", "id", 'CREATED', "createdAt" FROM "Subscription"
ON CONFLICT DO NOTHING;

INSERT INTO "SubscriptionActivity" ("id", "subscriptionId", "type", "createdAt")
SELECT 'migration-updated-' || "id", "id", 'UPDATED', "updatedAt"
FROM "Subscription" WHERE "updatedAt" > "createdAt"
ON CONFLICT DO NOTHING;
