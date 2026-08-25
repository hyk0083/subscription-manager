CREATE TYPE "RuleSetKind" AS ENUM ('PLAN', 'POLICY_GROUP');

ALTER TABLE "RuleSet" ADD COLUMN "kind" "RuleSetKind" NOT NULL DEFAULT 'PLAN';
ALTER TABLE "Subscription" ADD COLUMN "selectedRulePlanId" TEXT;

CREATE TABLE "SubscriptionPolicyGroup" (
  "subscriptionId" TEXT NOT NULL,
  "policyGroupId" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "SubscriptionPolicyGroup_pkey" PRIMARY KEY ("subscriptionId", "policyGroupId")
);
CREATE INDEX "SubscriptionPolicyGroup_subscriptionId_sortOrder_idx" ON "SubscriptionPolicyGroup"("subscriptionId", "sortOrder");
ALTER TABLE "SubscriptionPolicyGroup" ADD CONSTRAINT "SubscriptionPolicyGroup_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionPolicyGroup" ADD CONSTRAINT "SubscriptionPolicyGroup_policyGroupId_fkey"
  FOREIGN KEY ("policyGroupId") REFERENCES "PolicyGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_selectedRulePlanId_fkey"
  FOREIGN KEY ("selectedRulePlanId") REFERENCES "RuleSet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "RuleSet" SET "kind" = 'POLICY_GROUP'
WHERE "name" LIKE 'Tower 内置 · %';

UPDATE "Subscription" s SET "selectedRulePlanId" = first_link."ruleSetId"
FROM (
  SELECT DISTINCT ON ("subscriptionId") "subscriptionId", "ruleSetId"
  FROM "SubscriptionRuleSet" srs
  JOIN "RuleSet" rs ON rs."id" = srs."ruleSetId"
  WHERE srs."enabled" = true AND rs."kind" = 'PLAN'
  ORDER BY "subscriptionId", "sortOrder"
) first_link
WHERE s."id" = first_link."subscriptionId";

INSERT INTO "SubscriptionPolicyGroup" ("subscriptionId", "policyGroupId", "sortOrder")
SELECT srs."subscriptionId", pg."id", srs."sortOrder"
FROM "SubscriptionRuleSet" srs
JOIN "PolicyGroup" pg ON pg."ruleSetId" = srs."ruleSetId"
JOIN "RuleSet" rs ON rs."id" = srs."ruleSetId"
WHERE srs."enabled" = true AND (rs."kind" = 'POLICY_GROUP' OR srs."ruleSetId" <> (
  SELECT s."selectedRulePlanId" FROM "Subscription" s WHERE s."id" = srs."subscriptionId"
))
ON CONFLICT DO NOTHING;
