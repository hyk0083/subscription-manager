CREATE TABLE "SubscriptionYamlSource" (
  "subscriptionId" TEXT NOT NULL,
  "sourceSubscriptionId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionYamlSource_pkey" PRIMARY KEY ("subscriptionId", "sourceSubscriptionId")
);

CREATE INDEX "SubscriptionYamlSource_sourceSubscriptionId_idx" ON "SubscriptionYamlSource"("sourceSubscriptionId");

ALTER TABLE "SubscriptionYamlSource"
  ADD CONSTRAINT "SubscriptionYamlSource_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SubscriptionYamlSource"
  ADD CONSTRAINT "SubscriptionYamlSource_sourceSubscriptionId_fkey"
  FOREIGN KEY ("sourceSubscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "SubscriptionYamlSource" ("subscriptionId", "sourceSubscriptionId")
SELECT DISTINCT sn."subscriptionId", pn."sourceId"
FROM "SubscriptionNode" sn
JOIN "ProxyNode" pn ON pn."id" = sn."proxyNodeId"
WHERE pn."sourceType" = 'YAML_UPLOAD'
  AND pn."sourceId" IS NOT NULL
  AND pn."sourceId" <> sn."subscriptionId"
ON CONFLICT DO NOTHING;
