-- Persist the source selection that a subscription made when importing an
-- airport. Existing links stay LEGACY so their current selected node set is
-- preserved and can be remapped by stable node identity after the next sync.
CREATE TYPE "SubscriptionAirportSyncMode" AS ENUM ('LEGACY', 'ALL', 'REGIONS', 'NODES');

ALTER TABLE "SubscriptionAirport"
  ADD COLUMN "syncMode" "SubscriptionAirportSyncMode" NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN "syncRegions" JSONB,
  ADD COLUMN "syncNodeKeys" JSONB,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Preserve the selected airport nodes for legacy links before reconciling
-- historical snapshots. The full display identity is intentionally stored so
-- a later temporary upstream omission cannot erase the original selection.
UPDATE "SubscriptionAirport" AS link
SET "syncNodeKeys" = source.keys
FROM (
  SELECT
    node_link."subscriptionId",
    node."airportId",
    jsonb_agg(DISTINCT (
      lower(node."protocol") || '|' || lower(btrim(node."name"))
    )) AS keys
  FROM "SubscriptionNode" AS node_link
  JOIN "ProxyNode" AS node ON node."id" = node_link."proxyNodeId"
  WHERE node."airportId" IS NOT NULL
  GROUP BY node_link."subscriptionId", node."airportId"
) AS source
WHERE link."subscriptionId" = source."subscriptionId"
  AND link."airportId" = source."airportId";

-- Repair only unambiguous historical replacements. If an airport has two
-- active rows with the same visible identity, retaining the old reference is
-- safer than accidentally attaching every duplicate to one subscription.
WITH unique_active AS (
  SELECT fresh."airportId", lower(fresh."protocol") AS protocol_key,
    lower(btrim(fresh."name")) AS name_key,
    min(fresh."id") AS fresh_id
  FROM "ProxyNode" AS fresh
  WHERE fresh."status" = 'ACTIVE' AND fresh."airportId" IS NOT NULL
  GROUP BY fresh."airportId", lower(fresh."protocol"), lower(btrim(fresh."name"))
  HAVING count(*) = 1
), unique_stale_link AS (
  SELECT node_link."subscriptionId", stale."airportId",
    lower(stale."protocol") AS protocol_key,
    lower(btrim(stale."name")) AS name_key
  FROM "SubscriptionNode" AS node_link
  JOIN "ProxyNode" AS stale ON stale."id" = node_link."proxyNodeId"
  WHERE stale."status" = 'STALE' AND stale."airportId" IS NOT NULL
  GROUP BY node_link."subscriptionId", stale."airportId", lower(stale."protocol"), lower(btrim(stale."name"))
  HAVING count(*) = 1
)
INSERT INTO "SubscriptionNode" (
  "subscriptionId", "proxyNodeId", "sortOrder", "defaultSortOrder", "enabled", "createdAt"
)
SELECT
  stale_link."subscriptionId",
  fresh.fresh_id,
  stale_link."sortOrder",
  stale_link."defaultSortOrder",
  stale_link."enabled",
  stale_link."createdAt"
FROM "SubscriptionNode" AS stale_link
JOIN "ProxyNode" AS stale ON stale."id" = stale_link."proxyNodeId"
JOIN unique_active AS fresh ON fresh."airportId" = stale."airportId"
  AND fresh.protocol_key = lower(stale."protocol")
  AND fresh.name_key = lower(btrim(stale."name"))
JOIN unique_stale_link AS unique_link ON unique_link."subscriptionId" = stale_link."subscriptionId"
  AND unique_link."airportId" = stale."airportId"
  AND unique_link.protocol_key = lower(stale."protocol")
  AND unique_link.name_key = lower(btrim(stale."name"))
WHERE stale."status" = 'STALE'
  AND stale."airportId" IS NOT NULL
ON CONFLICT ("subscriptionId", "proxyNodeId") DO NOTHING;

DELETE FROM "SubscriptionNode" AS stale_link
USING "ProxyNode" AS stale
WHERE stale."id" = stale_link."proxyNodeId"
  AND stale."status" = 'STALE'
  AND stale."airportId" IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM (
      SELECT fresh."airportId", lower(fresh."protocol") AS protocol_key,
        lower(btrim(fresh."name")) AS name_key
      FROM "ProxyNode" AS fresh
      WHERE fresh."status" = 'ACTIVE' AND fresh."airportId" IS NOT NULL
      GROUP BY fresh."airportId", lower(fresh."protocol"), lower(btrim(fresh."name"))
      HAVING count(*) = 1
    ) AS fresh
    WHERE fresh."airportId" = stale."airportId"
      AND fresh.protocol_key = lower(stale."protocol")
      AND fresh.name_key = lower(btrim(stale."name"))
  )
  AND 1 = (
    SELECT count(*)
    FROM "SubscriptionNode" AS sibling_link
    JOIN "ProxyNode" AS sibling ON sibling."id" = sibling_link."proxyNodeId"
    WHERE sibling_link."subscriptionId" = stale_link."subscriptionId"
      AND sibling."airportId" = stale."airportId"
      AND sibling."status" = 'STALE'
      AND lower(sibling."protocol") = lower(stale."protocol")
      AND lower(btrim(sibling."name")) = lower(btrim(stale."name"))
  );
