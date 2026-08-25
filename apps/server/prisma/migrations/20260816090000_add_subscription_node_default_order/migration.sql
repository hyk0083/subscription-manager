ALTER TABLE "SubscriptionNode" ADD COLUMN "defaultSortOrder" INTEGER;

UPDATE "SubscriptionNode"
SET "defaultSortOrder" = "sortOrder";

ALTER TABLE "SubscriptionNode" ALTER COLUMN "defaultSortOrder" SET NOT NULL;
