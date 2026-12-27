CREATE TABLE "SubscriptionAirport" (
  "subscriptionId" TEXT NOT NULL,
  "airportId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionAirport_pkey" PRIMARY KEY ("subscriptionId", "airportId")
);

CREATE INDEX "SubscriptionAirport_airportId_idx" ON "SubscriptionAirport"("airportId");

ALTER TABLE "SubscriptionAirport"
  ADD CONSTRAINT "SubscriptionAirport_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SubscriptionAirport"
  ADD CONSTRAINT "SubscriptionAirport_airportId_fkey"
  FOREIGN KEY ("airportId") REFERENCES "Airport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "SubscriptionAirport" ("subscriptionId", "airportId")
SELECT DISTINCT sn."subscriptionId", pn."airportId"
FROM "SubscriptionNode" sn
JOIN "ProxyNode" pn ON pn."id" = sn."proxyNodeId"
WHERE pn."airportId" IS NOT NULL
ON CONFLICT DO NOTHING;
