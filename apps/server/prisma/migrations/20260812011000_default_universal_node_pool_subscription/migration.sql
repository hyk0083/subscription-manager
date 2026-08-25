ALTER TABLE "Subscription" ALTER COLUMN "format" SET DEFAULT 'UNIVERSAL';
UPDATE "Subscription"
SET "format" = 'UNIVERSAL'
WHERE "renderMode" = 'NODE_POOL';
