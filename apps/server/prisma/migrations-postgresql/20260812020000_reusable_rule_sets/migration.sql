CREATE TABLE "RuleSet" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RuleSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PolicyGroup" (
  "id" TEXT NOT NULL,
  "ruleSetId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'select',
  "nodeIds" JSONB,
  "regions" JSONB,
  "protocols" JSONB,
  "testUrl" TEXT,
  "interval" INTEGER,
  "tolerance" INTEGER,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "PolicyGroup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TrafficRule" (
  "id" TEXT NOT NULL,
  "policyGroupId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "noResolve" BOOLEAN NOT NULL DEFAULT false,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "TrafficRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SubscriptionRuleSet" (
  "subscriptionId" TEXT NOT NULL,
  "ruleSetId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SubscriptionRuleSet_pkey" PRIMARY KEY ("subscriptionId", "ruleSetId")
);

CREATE UNIQUE INDEX "RuleSet_name_key" ON "RuleSet"("name");
CREATE INDEX "PolicyGroup_ruleSetId_sortOrder_idx" ON "PolicyGroup"("ruleSetId", "sortOrder");
CREATE INDEX "TrafficRule_policyGroupId_sortOrder_idx" ON "TrafficRule"("policyGroupId", "sortOrder");
CREATE INDEX "SubscriptionRuleSet_ruleSetId_idx" ON "SubscriptionRuleSet"("ruleSetId");
CREATE INDEX "SubscriptionRuleSet_subscriptionId_sortOrder_idx" ON "SubscriptionRuleSet"("subscriptionId", "sortOrder");

ALTER TABLE "PolicyGroup" ADD CONSTRAINT "PolicyGroup_ruleSetId_fkey"
  FOREIGN KEY ("ruleSetId") REFERENCES "RuleSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrafficRule" ADD CONSTRAINT "TrafficRule_policyGroupId_fkey"
  FOREIGN KEY ("policyGroupId") REFERENCES "PolicyGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionRuleSet" ADD CONSTRAINT "SubscriptionRuleSet_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionRuleSet" ADD CONSTRAINT "SubscriptionRuleSet_ruleSetId_fkey"
  FOREIGN KEY ("ruleSetId") REFERENCES "RuleSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
