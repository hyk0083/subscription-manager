CREATE TABLE "SubscriptionAssignment" (
  "subscriptionId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionAssignment_pkey" PRIMARY KEY ("subscriptionId", "userId")
);

CREATE INDEX "SubscriptionAssignment_userId_idx" ON "SubscriptionAssignment"("userId");

ALTER TABLE "SubscriptionAssignment"
  ADD CONSTRAINT "SubscriptionAssignment_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionAssignment"
  ADD CONSTRAINT "SubscriptionAssignment_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "SubscriptionAssignment" ("subscriptionId", "userId")
SELECT "id", "userId" FROM "Subscription" WHERE "userId" IS NOT NULL
ON CONFLICT DO NOTHING;
