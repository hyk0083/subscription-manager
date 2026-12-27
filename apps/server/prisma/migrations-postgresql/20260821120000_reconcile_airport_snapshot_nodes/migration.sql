-- Airport source synchronization now stores only the latest successful
-- snapshot. Collapse rows created by the previous fingerprint-history model
-- before the new runtime reconciler starts applying that invariant.

CREATE TEMP TABLE "_AirportNodeSnapshotDuplicates" ON COMMIT DROP AS
WITH ranked AS (
  SELECT
    node."id",
    node."airportId",
    lower(btrim(node."protocol")) AS protocol_key,
    lower(btrim(node."name")) AS name_key,
    row_number() OVER (
      PARTITION BY node."airportId", lower(btrim(node."protocol")), lower(btrim(node."name"))
      ORDER BY
        CASE WHEN node."status" = 'ACTIVE' THEN 0 ELSE 1 END,
        node."lastSyncedAt" DESC NULLS LAST,
        node."updatedAt" DESC,
        node."id" ASC
    ) AS position
  FROM "ProxyNode" AS node
  WHERE node."sourceType" = 'AIRPORT'
    AND node."airportId" IS NOT NULL
)
SELECT duplicate."id" AS duplicate_id, canonical."id" AS canonical_id
FROM ranked AS duplicate
JOIN ranked AS canonical
  ON canonical."airportId" = duplicate."airportId"
  AND canonical.protocol_key = duplicate.protocol_key
  AND canonical.name_key = duplicate.name_key
  AND canonical.position = 1
WHERE duplicate.position > 1;

-- Preserve each subscription's existing node settings while remapping it to
-- the one canonical airport node. The compound key prevents duplicate links.
INSERT INTO "SubscriptionNode" (
  "subscriptionId", "proxyNodeId", "sortOrder", "defaultSortOrder", "enabled", "createdAt"
)
SELECT
  link."subscriptionId",
  duplicate.canonical_id,
  link."sortOrder",
  link."defaultSortOrder",
  link."enabled",
  link."createdAt"
FROM "SubscriptionNode" AS link
JOIN "_AirportNodeSnapshotDuplicates" AS duplicate
  ON duplicate.duplicate_id = link."proxyNodeId"
ON CONFLICT ("subscriptionId", "proxyNodeId") DO NOTHING;

DELETE FROM "SubscriptionNode" AS link
USING "_AirportNodeSnapshotDuplicates" AS duplicate
WHERE duplicate.duplicate_id = link."proxyNodeId";

DELETE FROM "ProxyNode" AS node
USING "_AirportNodeSnapshotDuplicates" AS duplicate
WHERE duplicate.duplicate_id = node."id";

-- A STALE airport row is old source history under the prior implementation;
-- it is not part of the latest complete snapshot. Do not touch YAML/manual
-- nodes, which deliberately have different lifecycle semantics.
CREATE TEMP TABLE "_AirportStaleNodes" ON COMMIT DROP AS
SELECT node."id"
FROM "ProxyNode" AS node
WHERE node."sourceType" = 'AIRPORT'
  AND node."status" = 'STALE';

DELETE FROM "SubscriptionNode" AS link
USING "_AirportStaleNodes" AS stale
WHERE stale."id" = link."proxyNodeId";

DELETE FROM "ProxyNode" AS node
USING "_AirportStaleNodes" AS stale
WHERE stale."id" = node."id";
