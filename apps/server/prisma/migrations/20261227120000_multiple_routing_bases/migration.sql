-- Keep the old primary key and all existing subscription tokens intact.
ALTER TABLE "RoutingPlan" ADD COLUMN "baseId" TEXT REFERENCES "RoutingPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "RoutingPlan" SET "baseId"='master' WHERE "userId" IS NOT NULL;
UPDATE "RoutingPlan" SET "name"='默认基础规则' WHERE "id"='master' AND "name"='总规则';
CREATE INDEX "RoutingPlan_baseId_idx" ON "RoutingPlan"("baseId");
CREATE UNIQUE INDEX "RoutingPlan_unique_base_name" ON "RoutingPlan"("name") WHERE "userId" IS NULL;
